import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AgenticRule } from '../../shared/pipeline'
import { readSettings } from '../config'
import type { AppEvent } from '../../shared/api-types'
import { emit } from '../events'
import { readState, updateState, type LiveRun, type SessionAgent, type SessionRecord } from '../state'
import { logCall, logRun, newToken, startRun, type RunEnd, type RunHandle } from './launch'
import { loadPrompt, systemText } from './prompts'

/**
 * Every agent session B-aide runs, through one path (planning/agents.md, Coming back and When a
 * run fails): resume a warm or small session with only what's new, otherwise start fresh from
 * the files; retry a crash once, start fresh once after a full context, pause on the usage limit
 * and carry on when it resets, and fail to the UI on the turn limit.
 */

/** A tool as the session sees it, and what code does with a call. */
export type ToolDef = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** Returns the result text; throw `ToolError` for an error the session should fix. */
  run: (session: LiveSession, args: Record<string, unknown>) => Promise<string>
}

export class ToolError extends Error {}

/** A session's context while B-aide runs: what its tools need. */
export type LiveSession = {
  dir: string
  id: string
  agent: SessionAgent
  /** What it's for: a node, task or fix ID, or a pipe run's `runKey(pipe, unit)`. */
  for: string
  root: string
  cwd: string
  /** A pipe's run: the pipe, its unit and the tree nodes it covers. */
  pipe?: PipeContext
  token: string
  tools: ToolDef[]
  /** What the app is told when the session changes: its root's endeavor by default (the legislator's is its rules). */
  event?: AppEvent
  /** Per run: reset at every start. Tools use it for one-per-turn checks. */
  turn: Record<string, unknown>
}

const live = new Map<string, LiveSession>()
const handles = new Map<string, RunHandle>()

/** Agent co-author names for trailers (planning/language.md, Authorship). */
const MODEL_NAMES: Record<string, string> = { fable: 'Claude Fable 5.2', opus: 'Claude Opus 5.5', sonnet: 'Claude Sonnet 5.5', haiku: 'Claude Haiku 5.5' }
export const agentName = (modelRef: string) => MODEL_NAMES[modelRef.split('/')[1] ?? ''] ?? 'Claude'

/** What a pipe's tools need to know about the run they're in. */
export type PipeContext = { id: string; name: string; unit: string; nodes: string[] }

export type AgentJob = {
  dir: string
  agent: SessionAgent
  /** The key its session is kept under, and its run shown on: the node, task or fix ID, or a pipe run's `runKey(pipe, unit)`. */
  for: string
  root: string
  cwd: string
  pipe?: PipeContext
  /** The system text's parts before the agentic rules; by default the shared block then the agent's own prompt file. */
  system?: string[]
  /** The agentic rules of its pipe, in the order they're injected. */
  rules: AgenticRule[]
  /** From its pipe's file (planning/conceptual/pipeline.md, What a pipe holds). */
  model: string
  effort: string
  builtInTools: string[]
  claudeMd: boolean
  maxTurns: number
  tools: ToolDef[]
  /** The whole first message, for a fresh session. Given the session's ID, for files in its run folder. */
  fresh: (sessionId: string) => Promise<string>
  /** Only what's new, then the instruction, for a resumed one. */
  resumed: (sessionId: string) => Promise<string>
  /** Never resume (after a hand edit to what the session saw). */
  forceFresh?: boolean
  /** The pipe version its system text was built from, for the usage log (chunk 11). */
  pipeVersion?: () => string | undefined
  longTools?: boolean
  /** What the app is told when the run changes; its root's endeavor by default. */
  event?: AppEvent
  /** Called when a run ends well; also after a failure is shown. */
  onEnd?: (end: RunEnd, session: LiveSession) => void | Promise<void>
}

const sessionKey = (agent: SessionAgent, forId: string) => `${agent}:${forId}`

/** Whether a session coming back is resumed: warm (inside the cache) or small (cheap to resend). */
function canResume(record: SessionRecord | undefined): record is SessionRecord {
  if (!record || record.noResume || !record.lastCallAt) return false
  const { comingBack } = readSettings()
  const warm = Date.now() - Date.parse(record.lastCallAt) < Number(comingBack.warmMinutes) * 60_000
  const small = record.contextTokens < Number(comingBack.smallTokens)
  return warm || small
}

/** Throttles card updates while a run streams. */
const emitters = new Map<string, NodeJS.Timeout>()
const eventOf = (job: { dir: string; root: string; event?: AppEvent }): AppEvent => job.event ?? { type: 'endeavor', project: job.dir, root: job.root }
function emitSoon(job: { dir: string; root: string; event?: AppEvent }) {
  const key = JSON.stringify(eventOf(job))
  if (emitters.has(key)) return
  emitters.set(
    key,
    setTimeout(() => {
      emitters.delete(key)
      emit(eventOf(job))
    }, 250),
  )
}

export function isRunning(dir: string, forId: string) {
  const run = readState(dir).runs[forId]
  return Boolean(run && !run.halt)
}

/**
 * Runs an agent for a job, coming back to its session when there is one. `how` names the
 * return path for the usage log. Resolves once the run has started.
 */
export async function runAgent(job: AgentJob, how: 'fresh' | 'auto' | 'retry' = 'auto', retryMessage?: string): Promise<void> {
  const settings = readSettings()
  const key = sessionKey(job.agent, job.for)
  const state = readState(job.dir)
  const existingId = state.dialogueSessions[key]
  const existing = existingId ? state.sessions[existingId] : undefined
  const resume = how !== 'fresh' && !job.forceFresh && canResume(existing)
  const record: SessionRecord =
    resume && existing
      ? existing
      : {
          id: randomUUID(),
          agent: job.agent,
          for: job.for,
          root: job.root,
          runFolder: '',
          cwd: job.cwd,
          model: job.model,
          effort: job.effort,
          lastCallAt: null,
          contextTokens: 0,
          runs: 0,
        }
  const token = newToken()
  const session: LiveSession = { dir: job.dir, id: record.id, agent: job.agent, for: job.for, root: job.root, cwd: job.cwd, ...(job.pipe ? { pipe: job.pipe } : {}), token, tools: job.tools, ...(job.event ? { event: job.event } : {}), turn: {} }
  live.set(record.id, session)

  const message = retryMessage && resume ? retryMessage : resume ? await job.resumed(record.id) : await job.fresh(record.id)
  const system = resume ? '' : await systemText(job.system ?? [loadPrompt('shared'), loadPrompt(job.agent)], job.cwd, job.rules)
  const startedAt = new Date().toISOString()
  const startContext = { value: 0 }
  const queued = state.runs[job.for]?.queued ?? []

  updateState(job.dir, (s) => {
    s.sessions[record.id] = record
    s.dialogueSessions[key] = record.id
    s.runs[job.for] = { sessionId: record.id, agent: job.agent, for: job.for, root: job.root, startedAt, calls: 0, turns: 0, maxTurns: job.maxTurns, contextTokens: 0, costUsd: 0, queued }
  })
  emit(eventOf(job))

  const updateRun = (change: (run: LiveRun) => void) =>
    updateState(job.dir, (s) => {
      const run = s.runs[job.for]
      if (run && run.sessionId === record.id) change(run)
    })

  let handle: RunHandle
  try {
    handle = await startRun(
      {
        agent: job.agent,
        sessionId: record.id,
        resume,
        cwd: job.cwd,
        systemText: system,
        message,
        builtInTools: job.builtInTools,
        model: record.model,
        effort: record.effort,
        maxTurns: job.maxTurns,
        claudeMd: job.claudeMd,
        token,
        longTools: job.longTools,
      },
      {
        onCall: ({ id, usage, contextTokens, tools }) => {
          if (!startContext.value) startContext.value = contextTokens
          updateRun((run) => {
            run.calls += 1
            run.turns += 1
            run.contextTokens = contextTokens
          })
          updateState(job.dir, (s) => {
            const r = s.sessions[record.id]
            if (r) {
              r.lastCallAt = new Date().toISOString()
              r.contextTokens = contextTokens
            }
          })
          logCall(record.id, { run: record.runs + 1, message: id, model: record.model, ...usage, contextTokens, tools })
          emitSoon(job)
        },
        onEnd: (end) => void onRunEnd(job, session, record, end, { how: resume ? 'resumed' : how === 'retry' ? 'retry' : 'fresh', startContext: startContext.value }),
      },
    )
  } catch (error) {
    updateRun((run) => {
      run.halt = 'failed'
      run.failure = { reason: 'crash', detail: error instanceof Error ? error.message : String(error), output: '' }
    })
    emit(eventOf(job))
    return
  }
  handles.set(job.for + '|' + job.dir, handle)
}

const resumeTimers = new Map<string, NodeJS.Timeout>()

async function onRunEnd(job: AgentJob, session: LiveSession, record: SessionRecord, end: RunEnd, meta: { how: string; startContext: number }) {
  handles.delete(job.for + '|' + job.dir)
  updateState(job.dir, (s) => {
    const r = s.sessions[record.id]
    if (r) {
      r.runs += 1
      r.runFolder = r.runFolder || record.id
      if (end.outcome === 'context-full') r.noResume = true
    }
  })
  const settings = readSettings()
  logRun({
    project: job.dir,
    agent: job.agent,
    ...(job.pipe ? { pipe: job.pipe.id, unit: job.pipe.unit, ...(job.pipeVersion?.() ? { pipeVersion: job.pipeVersion() } : {}) } : {}),
    for: job.for,
    session: record.id,
    how: meta.how,
    outcome: end.outcome,
    turns: end.turns,
    maxTurns: job.maxTurns,
    durationMs: end.durationMs,
    sessionCostUsd: end.costUsd,
    usage: end.raw?.model_usage_since_last_result ?? end.raw?.usage ?? null,
    startupTokens: meta.startContext,
    settings: { model: record.model, effort: record.effort, maxTurns: job.maxTurns, comingBack: settings.comingBack },
  })

  const setRun = (change: (run: LiveRun) => void) =>
    updateState(job.dir, (s) => {
      const run = s.runs[job.for]
      if (run && run.sessionId === record.id) change(run)
    })
  const failed = (reason: 'turn-limit' | 'crash' | 'context-full', detail: string) =>
    setRun((run) => {
      run.halt = 'failed'
      run.failure = { reason, detail, output: end.tail || end.text }
    })
  const attempt = (session.turn.attempt as number | undefined) ?? 0

  switch (end.outcome) {
    case 'success':
    case 'stopped': {
      const queued = readState(job.dir).runs[job.for]?.queued ?? []
      updateState(job.dir, (s) => {
        if (s.runs[job.for]?.sessionId === record.id) delete s.runs[job.for]
      })
      await job.onEnd?.(end, session)
      emit(eventOf(job))
      // Messages you sent while it ran go now, as its next turn
      if (queued.length && end.outcome === 'success') await deliverQueued(job, queued)
      return
    }
    case 'turn-limit':
      failed('turn-limit', `it reached its ${job.maxTurns}-turn limit`)
      break
    case 'crash':
      if (attempt === 0) {
        await runAgent(job, 'retry', 'Your last run ended before you finished (the process or the API failed). Carry on from where you were.')
        markAttempt(job, 1)
        return
      }
      failed('crash', `it failed again after an automatic retry: ${end.text.slice(0, 300)}`)
      break
    case 'context-full':
      if (attempt === 0) {
        await runAgent(job, 'fresh')
        markAttempt(job, 1)
        return
      }
      failed('context-full', 'its context filled up twice')
      break
    case 'usage-limit': {
      const resumesAt = end.resetsAt ?? new Date(Date.now() + 15 * 60_000).toISOString()
      setRun((run) => {
        run.halt = 'paused'
        run.resumesAt = resumesAt
      })
      const key = job.for + '|' + job.dir
      clearTimeout(resumeTimers.get(key))
      resumeTimers.set(
        key,
        setTimeout(() => void runAgent(job, 'retry', 'You were paused on the usage limit, which has now reset. Carry on from where you were.'), Math.max(5_000, Date.parse(resumesAt) - Date.now() + 30_000)),
      )
      break
    }
  }
  emit(eventOf(job))
}

function markAttempt(job: AgentJob, attempt: number) {
  const id = readState(job.dir).runs[job.for]?.sessionId
  const session = id ? live.get(id) : undefined
  if (session) session.turn.attempt = attempt
}

/** Delivery for messages queued while an agent ran; each job decides how (a pipe's run appends your turns to its conversation). */
const queueHandlers = new Map<SessionAgent, (job: AgentJob, messages: string[]) => Promise<void>>()
export const onQueued = (agent: SessionAgent, handler: (job: AgentJob, messages: string[]) => Promise<void>) => queueHandlers.set(agent, handler)
async function deliverQueued(job: AgentJob, messages: string[]) {
  await queueHandlers.get(job.agent)?.(job, messages)
}

/** Adds a message to the queue of the run going for `forId`. */
export function queueMessage(dir: string, forId: string, text: string) {
  updateState(dir, (s) => {
    const run = s.runs[forId]
    if (run) run.queued.push(text)
  })
}

/** Stop: ends the run going for `forId`, keeping its work; Retry brings it back. */
export function stopRun(dir: string, forId: string) {
  const handle = handles.get(forId + '|' + dir)
  if (handle) handle.stop()
  else
    updateState(dir, (s) => {
      delete s.runs[forId]
    })
}

/** Clears a halted run's record, before Retry starts it again. */
export function clearRun(dir: string, forId: string) {
  updateState(dir, (s) => void delete s.runs[forId])
}

// ---- The MCP server's side: /api/agent/<session>/tools and /call ----

const toolResult = (text: string, isError = false) => ({ content: [{ type: 'text', text }], isError })

/** Answers B-aide's MCP server for one session; `false` if the path isn't an agent route. */
export async function handleAgentRoute(req: IncomingMessage, res: ServerResponse, pathname: string, readBody: () => Promise<unknown>): Promise<boolean> {
  const match = pathname.match(/^\/api\/agent\/([^/]+)\/(tools|call)$/)
  if (!match) return false
  const send = (status: number, body: unknown) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(body))
  }
  const session = live.get(decodeURIComponent(match[1]!))
  if (!session || req.headers['x-b-aide-token'] !== session.token) {
    send(403, { error: 'Unknown session' })
    return true
  }
  if (match[2] === 'tools') {
    send(200, { tools: session.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
    return true
  }
  const { name, arguments: args } = (await readBody()) as { name?: string; arguments?: Record<string, unknown> }
  const tool = session.tools.find((t) => t.name === name)
  if (!tool) {
    send(200, toolResult(`No tool named ${name}.`, true))
    return true
  }
  try {
    send(200, toolResult(await tool.run(session, args ?? {})))
  } catch (error) {
    send(200, toolResult(error instanceof Error ? error.message : String(error), true))
  }
  emit(eventOf(session))
  return true
}
