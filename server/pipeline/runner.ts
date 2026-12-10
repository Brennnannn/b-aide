import { createHash } from 'node:crypto'
import type { DialogueTurn } from '../../shared/api-types'
import { cardRun, unitTop, type PipeStart } from '../../shared/node-state'
import { agenticRulesFor, SIGN_OFF, type AgentPipe, type MechanicalPipe } from '../../shared/pipeline'
import { emit } from '../events'
import { git, gitMaybe, showFile } from '../git'
import { readState, runKey, updateState, type PipeRunRecord } from '../state'
import { parseTree, rootOf, type Tree } from '../endeavors/format'
import { approvalsOn, rootPipeline, stateBranch } from '../endeavors/states'
import { appendTurn, artifactPath, endeavorWorktree, readConversation, readRootFiles, unitWorktree, yourName } from '../endeavors/store'
import { ensureUnitWorktree } from './unit-worktree'
import { fill, loadPrompt, templateParts } from '../agents/prompts'
import { agentName, clearRun, isRunning, onQueued, queueMessage, runAgent, stopRun, type AgentJob, type PipeContext } from '../agents/sessions'
import { landApproval, onLanded, previewApproval, TipMovedError } from './approvals'
import { readCatalog } from './catalog'
import { approvalDraft, failedExit, offerThrough, passOffer, stepContext, unitBase, type ExitRun, type OfferResult } from './exit'
import { advance, markAbortedAtConfirm, markContinue, markRetry, markSkip, mechanicalRulesFor, planProcedure, stepsGoing, stopStep } from './mechanical'
import { pipeBreadcrumb, pipeTools, unitTreeText } from './tools'

/**
 * The agent-pipe runner (planning/pipeline-build.md, chunk 3): any agent pipe of a root's
 * snapshot, run on a unit through the one session path (`agents/sessions.ts`), keyed by pipe and
 * unit. Its system text is B-aide's shared block (plus the tree tools' part for a node pipe), the
 * pipe's base prompt, then its agentic rules; its first message is B-aide's one template; its
 * turns come from the pipe's limit. A run ends by offering its approval, throwing a concern, or
 * neither, which leaves it waiting on your reply. You start a manual pipe (with an optional
 * message), Accept or Decline what it offers, reply, Stop and Retry; a pipe that starts
 * automatically starts once its wait is met, after every landing.
 *
 * A mechanical pipe (chunk 5) has no agent: its run is its attached mechanical rules' steps, in
 * name order; a `confirm` step waits for your Continue or Abort, and a failed step for your Retry
 * step, Skip step or Abort. An agent pipe's offer runs its mechanical rules first (`exit.ts`).
 *
 * Runs here: pipes that apply to a node, sub-tree and root pipes (consolidations, chunk 6), and
 * artifact pipes on either's artifact. A consolidated unit (`<top>@<pipe>`) works in a worktree
 * of its own (`unit-worktree.ts`). Sign-off comes with chunk 8.
 */

type Trigger = { kind: 'start'; message: boolean } | { kind: 'reply' } | { kind: 'declined' } | { kind: 'retry' } | { kind: 'exit-failed'; text: string }

/** A pipe's run as code needs it: the pipe's file, its place in the snapshot, the unit, and where it works. */
type RunContext = {
  dir: string
  root: string
  pipe: AgentPipe | MechanicalPipe
  context: PipeContext
  settings: Parameters<typeof pipeTools>[0]
  index: number
  /** Where it works: a consolidated unit's own worktree, else the root's. */
  worktree: string
  /** `B_AIDE_ARTIFACT`: the file holding the unit's work. */
  artifact: string
  tree: Tree
  start: PipeStart | undefined
}

async function runContext(dir: string, pipeId: string, unit: string, starting = false): Promise<RunContext> {
  const root = rootOf(unit)
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const pipeline = await rootPipeline(dir, root, tree, files)
  if (!pipeline.snapshot) throw new Error(pipeline.problem ?? `${root} has no pipeline.`)
  const index = pipeline.snapshot.pipes.findIndex((p) => p.id === pipeId)
  const step = pipeline.snapshot.pipes[index]
  if (!step) throw new Error(`${pipeId} isn't in ${root}'s pipeline.`)
  const catalog = await readCatalog(dir)
  const pipe = catalog.pipes.find((p) => p.id === pipeId)
  if (!pipe) throw new Error(`There's no b-aide/pipes/${pipeId}/pipe.md on ${catalog.completeBranch}.`)
  // A pipe whose file has errors (an unknown kind, a bad field) doesn't start (decided 2026-12-09); a run already going can still be answered
  const errors = catalog.problems.filter((p) => p.level === 'error' && p.place.kind === 'pipe' && p.place.id === pipeId)
  if (errors.length && starting) throw new Error(`b-aide/pipes/${pipeId}/pipe.md has ${errors.length === 1 ? 'an error' : `${errors.length} errors`}, so ${step.name} can't run: ${errors.map((e) => e.message).join(' ')}`)
  if (pipe.kind === 'sign-off') throw new Error(`${step.name} is Sign-off; B-aide can't run it yet.`)
  if (!tree.nodes.has(unitTop(unit))) throw new Error(`No node ${unitTop(unit)}.`)
  if (!endeavorWorktree(dir, root)) throw new Error(`${root} has no endeavor worktree.`)
  // A consolidated unit works in a worktree of its own, forked at its first run (decided 2026-12-09)
  const worktree = unit.includes('@') ? (starting ? await ensureUnitWorktree(dir, unit) : unitWorktree(dir, unit)) : endeavorWorktree(dir, root)
  if (!worktree) throw new Error(`${unit} has no worktree.`)
  const start = pipeline.state?.starts.find((s) => s.pipe === pipeId && s.unit === unit)
  // The nodes it covers: the run's own once it has one, else its batch (or the whole unit, pressed again on a unit it approved)
  const nodes = readState(dir).pipeRuns[runKey(pipeId, unit)]?.nodes ?? (start?.batch.length ? start.batch : (start?.nodes ?? [unitTop(unit)]))
  return {
    dir,
    root,
    pipe,
    context: { id: pipe.id, name: step.name, unit, nodes },
    settings: { snapshot: pipeline.snapshot, approves: step.approves, nodePipe: step.appliesTo === 'node', consolidated: unit.includes('@') },
    index,
    worktree,
    artifact: await artifactPath(dir, unit),
    tree,
    start,
  }
}

// ---- The first message (planning/conceptual/pipeline.md, The first message is B-aide's) ----

const hashTurns = (turns: DialogueTurn[]) => createHash('sha1').update(JSON.stringify(turns.map((t) => [t.name, t.text, t.findings ?? '']))).digest('hex')
const turnsText = (turns: DialogueTurn[]) => turns.map((t) => `**${t.name}:** ${t.text}${t.findings ? `\n\n<details><summary>Findings</summary>\n\n${t.findings}\n\n</details>` : ''}`).join('\n\n')

/** The previous pipe's artifact for an artifact pipe: its approval's manifest, commit and the files it changed. */
async function incomingArtifact(ctx: RunContext): Promise<string | null> {
  if (ctx.settings.nodePipe || ctx.index === 0) return null
  const previous = ctx.settings.snapshot.pipes[ctx.index - 1]!
  const approvals = await approvalsOn(ctx.dir, await stateBranch(ctx.dir, ctx.root), ctx.root)
  const approval = approvals.find((a) => a.pipe === previous.id && a.unit === ctx.context.unit)
  if (!approval) return null
  const body = (await gitMaybe(ctx.dir, ['log', '-1', '--format=%b', approval.commit])) ?? ''
  const manifest = body.split(/^B-aide-Pipe: /m)[0]!.trim()
  const changed = (await git(ctx.dir, ['show', '--name-only', '--format=', approval.commit])).trim()
  // A consolidation's artifact is pasted in full: it's the brief this run works from
  const file = ctx.context.unit.includes('@') ? await showFile(ctx.dir, approval.commit, ctx.artifact) : null
  return [
    `${previous.name} approved this unit in commit ${approval.commit.slice(0, 7)} (see \`git show ${approval.commit.slice(0, 7)}\`).`,
    `Its manifest:\n\n${manifest || '(none)'}`,
    `Files it changed:\n${changed ? changed.split(/\r?\n/).map((f) => `- ${f}`).join('\n') : '(none)'}`,
    file !== null ? `${previous.name}'s artifact, \`${ctx.artifact}\`, in full:\n\n${file}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** The job for one run of a pipe on a unit: tools, system text, first message, what's new on a resume, and what its end means. */
async function pipeJob(ctx: RunContext, trigger: Trigger): Promise<AgentJob> {
  const { dir, root, context } = ctx
  const pipe = ctx.pipe
  if (pipe.kind !== 'agent') throw new Error(`${context.name} is a mechanical pipe: it has no agent.`)
  const key = runKey(pipe.id, context.unit)
  const name = await yourName(dir)
  const catalog = await readCatalog(dir)
  const sessionId = readState(dir).dialogueSessions[`pipe:${key}`]
  const record = sessionId ? readState(dir).sessions[sessionId] : undefined
  const turnsNow = readConversation(dir, context.unit, pipe.id)
  // A hand edit to turns the session already saw: it can't be resumed
  const editedByHand = Boolean(record?.seenTurns && record.seenHash && hashTurns(turnsNow.slice(0, record.seenTurns)) !== record.seenHash)
  const top = ctx.tree.nodes.get(unitTop(context.unit))!

  /** Your message is said as the message itself; the conversation shows everything before it. */
  const split = (turns: DialogueTurn[]) => {
    const last = turns[turns.length - 1]
    const yours = trigger.kind !== 'retry' && trigger.kind !== 'exit-failed' && !(trigger.kind === 'start' && !trigger.message) && last?.who === 'you' ? last : undefined
    return { earlier: yours ? turns.slice(0, -1) : turns, yours }
  }
  const message = (parts: Record<string, string>, yours: DialogueTurn | undefined) => {
    if (trigger.kind === 'retry') return fill(parts['5d'] ?? '', { name })
    if (trigger.kind === 'exit-failed') return trigger.text
    if (trigger.kind === 'declined') return `${fill(parts['5c'] ?? '', { name })}\n\n${yours?.text ?? ''}`.trim()
    if (yours) return yours.text
    return trigger.kind === 'reply' ? fill(parts['5b'] ?? '', { name }) : fill(parts['5a'] ?? '', { name })
  }

  return {
    dir,
    agent: 'pipe',
    for: key,
    root,
    cwd: ctx.worktree,
    pipe: context,
    system: [loadPrompt('pipe'), ctx.settings.nodePipe ? loadPrompt('pipe.node') : '', ctx.settings.consolidated ? loadPrompt('pipe.unit') : '', pipe.prompt],
    rules: agenticRulesFor(pipe.id, catalog),
    model: pipe.model,
    effort: pipe.effort,
    builtInTools: pipe.tools,
    claudeMd: true,
    maxTurns: Math.min(pipe.maxTurns.cap, pipe.maxTurns.base + pipe.maxTurns.perNode * context.nodes.length),
    tools: pipeTools(ctx.settings),
    forceFresh: editedByHand,
    fresh: async () => {
      const parts = templateParts('pipe.first-message')
      const artifact = await incomingArtifact(ctx)
      const step = ctx.settings.snapshot.pipes[ctx.index]!
      const gathers = step.appliesTo === 'sub-tree' || step.appliesTo === 'root'
      const values = {
        pipe_name: context.name,
        name,
        worktree_path: ctx.worktree,
        unit_words: ctx.settings.nodePipe
          ? `the node "${top.title}" (${top.id})`
          : gathers
            ? `the ${step.appliesTo} under "${top.title}" (unit ${context.unit}): ${context.nodes.length} node${context.nodes.length === 1 ? '' : 's'} to work on${ctx.start && ctx.start.context.length ? `, and ${ctx.start.context.length} already past this pipe, as context` : ''}`
            : `${ctx.settings.snapshot.pipes[ctx.index - 1]?.name ?? 'the previous pipe'}'s artifact on "${top.title}" (unit ${context.unit})`,
        tree: context.unit.includes('@') ? await unitTreeText(dir, top.id, context.nodes) : await pipeBreadcrumb(dir, top.id),
        artifact: artifact ?? '',
        artifact_path: ctx.artifact,
      }
      const { earlier, yours } = split(readConversation(dir, context.unit, pipe.id))
      const out = [fill(parts['1'] ?? '', values), ...(gathers ? [fill(parts['1b'] ?? '', values)] : []), fill(parts['2'] ?? '', values)]
      if (artifact) out.push(fill(parts['3'] ?? '', values))
      if (earlier.length) out.push(fill(parts['4'] ?? '', { ...values, conversation: turnsText(earlier) }))
      out.push(message(parts, yours))
      return out.join('\n\n')
    },
    resumed: async () => {
      const parts = templateParts('pipe.first-message')
      const turns = readConversation(dir, context.unit, pipe.id)
      const { earlier, yours } = split(turns.slice(Math.min(record?.seenTurns ?? 0, turns.length)))
      const header = earlier.length ? fill(parts['6'] ?? '', { conversation: turnsText(earlier) }) : ''
      return [header, message(parts, yours)].filter(Boolean).join('\n\n')
    },
    onEnd: async (end, session) => {
      const landed = session.turn.offered === 'landed'
      const turns = landed ? [] : readConversation(dir, context.unit, pipe.id)
      updateState(dir, (s) => {
        const r = s.sessions[session.id]
        if (r) {
          r.seenTurns = turns.length
          r.seenHash = hashTurns(turns)
        }
      })
      if (landed) return
      const concern = session.turn.concern as { self?: boolean; pausedOn?: string } | undefined
      if (end.outcome === 'success' && !session.turn.replied && !session.turn.offered && !concern) {
        // It ended without a word: say so in the conversation rather than leave your message unanswered in silence
        appendTurn(dir, ctx.tree, context.unit, pipe.id, { name: 'B-aide', text: 'The run ended without replying or offering its approval. Write again, or press Retry.' })
      }
      updateState(dir, (s) => {
        const r = s.pipeRuns[key]
        if (!r) return
        r.status = 'waiting'
        r.waitingFor = 'reply'
        delete r.pausedOn
        if (session.turn.offered === 'waiting' && r.offer) r.waitingFor = 'accept'
        else if (session.turn.offered === 'confirm') r.waitingFor = 'continue'
        else if (concern?.pausedOn) {
          r.status = 'paused'
          r.pausedOn = concern.pausedOn
          delete r.waitingFor
        }
      })
    },
  }
}

// ---- What you do ----

const busy = new Set<string>()

/** Starts a run: its record, your message (if any) as the conversation's next turn, then the session. */
async function launch(ctx: RunContext, trigger: Trigger, how: 'auto' | 'retry' = 'auto', retryMessage?: string) {
  const key = runKey(ctx.pipe.id, ctx.context.unit)
  await noteBase(ctx)
  updateState(ctx.dir, (s) => {
    const r: PipeRunRecord = s.pipeRuns[key] ?? { pipe: ctx.pipe.id, unit: ctx.context.unit, root: ctx.root, nodes: ctx.context.nodes, status: 'running' }
    r.status = 'running'
    delete r.waitingFor
    delete r.pausedOn
    delete r.offer
    s.pipeRuns[key] = r
  })
  clearRun(ctx.dir, key)
  emit({ type: 'endeavor', project: ctx.dir, root: ctx.root })
  await runAgent(await pipeJob(ctx, trigger), how, retryMessage)
}

/** The record of a run that's beginning, with its `B_AIDE_BASE` kept for the run's life. */
async function noteBase(ctx: RunContext) {
  const key = runKey(ctx.pipe.id, ctx.context.unit)
  if (readState(ctx.dir).pipeRuns[key]?.base) return
  const previous = !ctx.settings.nodePipe && ctx.index > 0 ? ctx.settings.snapshot.pipes[ctx.index - 1]!.id : null
  const base = await unitBase(ctx.dir, ctx.root, previous, ctx.context.unit)
  updateState(ctx.dir, (s) => {
    const r = s.pipeRuns[key]
    if (r) r.base = base
    else s.pipeRuns[key] = { pipe: ctx.pipe.id, unit: ctx.context.unit, root: ctx.root, nodes: ctx.context.nodes, status: 'running', base }
  })
}

const exitRunOf = (ctx: RunContext): ExitRun => ({
  dir: ctx.dir,
  root: ctx.root,
  worktree: ctx.worktree,
  port: readState(ctx.dir).worktrees[ctx.context.unit.includes('@') ? ctx.context.unit : ctx.root]?.port,
  pipe: { id: ctx.pipe.id, name: ctx.context.name },
  unit: ctx.context.unit,
  nodes: ctx.context.nodes,
  artifact: ctx.artifact,
})

/** An offer gone through out of the agent's turn (after your Continue, or your Accept once the tip moved): what's refused goes back to the agent. */
async function afterOffer(ctx: RunContext, result: OfferResult) {
  if (result.kind === 'confirm') return setRun(ctx, (r) => Object.assign(r, { status: 'waiting', waitingFor: 'continue' }))
  if (result.kind === 'conflict' || result.kind === 'failed') return launch(ctx, { kind: 'exit-failed', text: result.text })
}

const modelOf = (ctx: RunContext) => {
  const sessionId = readState(ctx.dir).dialogueSessions[`pipe:${runKey(ctx.pipe.id, ctx.context.unit)}`]
  const model = (sessionId && readState(ctx.dir).sessions[sessionId]?.model) || (ctx.pipe.kind === 'agent' ? ctx.pipe.model : '')
  return model ? agentName(model) : ''
}

/**
 * Start: a manual pipe on your press (with an optional message, its conversation's first turn),
 * or an automatic one once its wait is met. Your press also works on a unit the pipe has
 * already approved, as long as its wait is met and nothing overlaps (reopening a node's Dialogue).
 */
export async function startPipe(dir: string, pipeId: string, unit: string, text: string | undefined, by: 'you' | 'auto') {
  const key = `${dir}|${runKey(pipeId, unit)}`
  if (busy.has(key)) return
  busy.add(key)
  try {
    const ctx = await runContext(dir, pipeId, unit, true)
    const start = ctx.start
    if (!start) throw new Error(`${ctx.context.name} can't start on ${unit}.`)
    if (by === 'auto' ? !start.startable : !start.pressable) {
      if (!start.waitMet) throw new Error(`${ctx.context.name} waits on ${start.waitingOn.join(', ')}.`)
      if (start.overlap.length) throw new Error(`${ctx.context.name} can't start while a run holds ${start.overlap.join(', ')}.`)
      throw new Error(`${ctx.context.name} starts ${by === 'you' ? 'automatically' : 'manually'}.`)
    }
    const message = text?.trim()
    if (ctx.pipe.kind === 'mechanical') {
      if (message) throw new Error(`${ctx.context.name} is a mechanical pipe: it takes no message.`)
      await startMechanical(ctx)
      return
    }
    if (message) appendTurn(dir, ctx.tree, unit, pipeId, { name: await yourName(dir), text: message })
    await launch(ctx, { kind: 'start', message: Boolean(message) })
  } finally {
    busy.delete(key)
  }
}

/** Your reply to a run waiting on you (or paused on its concern): your turn goes in, and the run goes on; mid-run, it waits its turn. */
export async function replyToRun(dir: string, pipeId: string, unit: string, text: string) {
  const message = text.trim()
  if (!message) throw new Error('Write a message first.')
  const key = runKey(pipeId, unit)
  if (isRunning(dir, key)) {
    queueMessage(dir, key, message)
    emit({ type: 'endeavor', project: dir, root: rootOf(unit) })
    return
  }
  const ctx = await runContext(dir, pipeId, unit)
  appendTurn(dir, ctx.tree, unit, pipeId, { name: await yourName(dir), text: message })
  await launch(ctx, { kind: 'reply' })
}

/** Decline: the offer is withdrawn and your words go to the agent as its next message. */
export async function declineOffer(dir: string, pipeId: string, unit: string, text: string) {
  const message = text.trim()
  if (!message) throw new Error('Say what to change: your words go to the agent.')
  const record = readState(dir).pipeRuns[runKey(pipeId, unit)]
  if (record?.status !== 'waiting' || record.waitingFor !== 'accept') throw new Error('Nothing is waiting for your Accept there.')
  const ctx = await runContext(dir, pipeId, unit)
  appendTurn(dir, ctx.tree, unit, pipeId, { name: await yourName(dir), text: message })
  await gitMaybe(dir, ['update-ref', '-d', `refs/b-aide/offers/${pipeId}/${unit}`])
  await launch(ctx, { kind: 'declined' })
}

/** Accept: the offered approval lands on the endeavor branch, by compare-and-swap on the tip as it is now. */
export async function acceptOffer(dir: string, pipeId: string, unit: string) {
  const key = runKey(pipeId, unit)
  const record = readState(dir).pipeRuns[key]
  if (record?.status !== 'waiting' || record.waitingFor !== 'accept' || !record.offer) throw new Error('Nothing is waiting for your Accept there.')
  const ctx = await runContext(dir, pipeId, unit)
  const sessionId = readState(dir).dialogueSessions[`pipe:${key}`]
  try {
    await landApproval(await approvalDraft(dir, record, record.offer.summary, modelOf(ctx), ctx.settings.nodePipe))
  } catch (error) {
    if (!(error instanceof TipMovedError)) throw error
    // The endeavor branch moved since the offer: the unit's worktree takes it in and its rules run again; you've accepted, so it lands if they pass
    await afterOffer(ctx, await offerThrough(exitRunOf(ctx), record.offer.summary, modelOf(ctx), 'automatically', ctx.settings.nodePipe, await yourName(dir)))
  }
  // The conversation is closed: a later run on this unit starts a new one, and a warm session sees it from the start
  updateState(dir, (s) => {
    const r = sessionId ? s.sessions[sessionId] : undefined
    if (r) {
      r.seenTurns = 0
      r.seenHash = hashTurns([])
    }
  })
  emit({ type: 'endeavor', project: dir, root: ctx.root })
}

/**
 * Retry: a run that couldn't start starts again; a mechanical pipe's failed step runs again
 * (Retry step); an agent's failed run comes back through the one path, told to carry on.
 */
export async function retryRun(dir: string, pipeId: string, unit: string) {
  const key = runKey(pipeId, unit)
  const record = readState(dir).pipeRuns[key]
  if (record?.problem) {
    updateState(dir, (s) => void delete s.pipeRuns[key])
    try {
      const ctx = await runContext(dir, pipeId, unit)
      await startPipe(dir, pipeId, unit, undefined, ctx.settings.snapshot.pipes[ctx.index]!.starts === 'automatically' ? 'auto' : 'you')
    } catch (error) {
      couldntStart(dir, pipeId, unit, error)
      throw error
    }
    return
  }
  const ctx = await runContext(dir, pipeId, unit)
  if (record?.procedure?.at === 'pipe') return answerStep(ctx, 'retry')
  await launch(ctx, { kind: 'retry' }, 'retry', 'Your last run stopped before you finished. Carry on from where you were.')
}

/** A run that couldn't start, recorded as failed with why, so its card says so and Retry can try again. */
function couldntStart(dir: string, pipeId: string, unit: string, error: unknown) {
  const problem = error instanceof Error ? error.message : String(error)
  updateState(dir, (s) => {
    s.pipeRuns[runKey(pipeId, unit)] = { pipe: pipeId, unit, root: rootOf(unit), nodes: [unitTop(unit)], status: 'failed', problem }
  })
  emit({ type: 'endeavor', project: dir, root: rootOf(unit) })
}

/** Stop: the running step of its mechanical rules fails with its output so far; otherwise the agent stops. */
export function stopPipeRun(dir: string, pipeId: string, unit: string) {
  const key = runKey(pipeId, unit)
  if (!stopStep(dir, key)) stopRun(dir, key)
}

// ---- Mechanical rules: a mechanical pipe's run, and an agent pipe's exit after a confirm ----

/** A mechanical pipe's run: its rules planned on the record, then its steps, in the background. */
async function startMechanical(ctx: RunContext) {
  const key = runKey(ctx.pipe.id, ctx.context.unit)
  updateState(ctx.dir, (s) => void delete s.pipeRuns[key])
  await noteBase(ctx)
  const record = readState(ctx.dir).pipeRuns[key]!
  const catalog = await readCatalog(ctx.dir)
  const procedure = await planProcedure({ worktree: ctx.worktree, base: record.base!, rules: mechanicalRulesFor(ctx.pipe.id, catalog), at: 'pipe' })
  updateState(ctx.dir, (s) => {
    const r = s.pipeRuns[key]
    if (r) Object.assign(r, { status: 'running', procedure })
  })
  emit({ type: 'endeavor', project: ctx.dir, root: ctx.root })
  void proceed(ctx)
}

const setRun = (ctx: RunContext, change: (r: PipeRunRecord) => void) => {
  updateState(ctx.dir, (s) => {
    const r = s.pipeRuns[runKey(ctx.pipe.id, ctx.context.unit)]
    if (r) change(r)
  })
  emit({ type: 'endeavor', project: ctx.dir, root: ctx.root })
}

/** What a mechanical pipe's approval says it did. */
function mechanicalSummary(procedure: NonNullable<PipeRunRecord['procedure']>) {
  const ran = procedure.rules.map((r) => `\`${r.name}\``)
  const skipped = procedure.rules.flatMap((r) => r.steps.filter((st) => st.status === 'skipped').map((st) => `\`${st.text}\` (${r.name})`))
  return [
    ran.length ? `Ran ${ran.join(', ')}: every step passed${skipped.length ? `, except ${skipped.join(', ')}, which you skipped` : ''}.` : 'No mechanical rule is attached, so there was nothing to run.',
    procedure.notMatched.length ? `Not run, since the change touches none of their paths: ${procedure.notMatched.map((n) => `\`${n}\``).join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * Takes a run's mechanical steps forward and acts on where they stop. On a mechanical pipe: all
 * passed lands its approval (or offers it for your Accept); a `confirm` waits for your Continue;
 * a failed step waits for you. At an agent pipe's exit: all passed puts the agent's offer
 * through; a failure goes back to the agent, counted toward escalation.
 */
async function proceed(ctx: RunContext) {
  const run = exitRunOf(ctx)
  try {
    const outcome = await advance(stepContext(run))
    const record = readState(ctx.dir).pipeRuns[runKey(ctx.pipe.id, ctx.context.unit)]
    const procedure = record?.procedure
    if (!record || !procedure) return
    if (outcome.kind === 'confirm') return setRun(ctx, (r) => Object.assign(r, { status: 'waiting', waitingFor: 'continue' }))
    const approves = ctx.settings.approves
    if (procedure.at === 'pipe') {
      if (outcome.kind === 'failed') return setRun(ctx, (r) => Object.assign(r, { status: 'failed', waitingFor: undefined }))
      const summary = mechanicalSummary(procedure)
      const draft = await approvalDraft(ctx.dir, record, summary, '', ctx.settings.nodePipe)
      if (approves === 'automatically') {
        await landApproval(draft)
        return
      }
      const preview = await previewApproval(draft)
      return setRun(ctx, (r) => Object.assign(r, { status: 'waiting', waitingFor: 'accept', offer: { summary, commit: preview.commit, base: preview.base, at: new Date().toISOString() } }))
    }
    // An agent pipe's exit, gone on after your Continue or Abort
    if (outcome.kind === 'passed') {
      const passed = await passOffer(run, procedure.summary ?? '', modelOf(ctx), approves, ctx.settings.nodePipe)
      // The endeavor tip moved into the unit's worktree: its rules run again
      if (passed.moved) await afterOffer(ctx, await offerThrough(run, procedure.summary ?? '', modelOf(ctx), approves, ctx.settings.nodePipe, await yourName(ctx.dir)))
      return
    }
    const failed = await failedExit(run, outcome.failures, await yourName(ctx.dir))
    await launch(ctx, { kind: 'exit-failed', text: failed.text })
  } catch (error) {
    console.error(`${ctx.context.name} on ${ctx.context.unit}:`, error)
    setRun(ctx, (r) => Object.assign(r, { status: 'failed', waitingFor: undefined, problem: error instanceof Error ? error.message : String(error) }))
  }
}

/** Your answer to a mechanical step: Continue at a confirm, Retry step or Skip step on a failure, or Abort at either. */
async function answerStep(ctx: RunContext, answer: 'continue' | 'retry' | 'skip' | 'abort') {
  const key = runKey(ctx.pipe.id, ctx.context.unit)
  const record = readState(ctx.dir).pipeRuns[key]
  const procedure = record?.procedure
  if (!record || !procedure) throw new Error(`${ctx.context.name} has no steps going on ${ctx.context.unit}.`)
  if (stepsGoing(ctx.dir, key)) throw new Error('Its steps are running; Stop the running step first.')
  const atConfirm = record.status === 'waiting' && record.waitingFor === 'continue'
  const atFailure = record.status === 'failed' && procedure.at === 'pipe'
  if ((answer === 'continue' && !atConfirm) || ((answer === 'retry' || answer === 'skip') && !atFailure) || (answer === 'abort' && !atConfirm && !atFailure)) {
    throw new Error(`Nothing on ${ctx.context.name} is waiting for that.`)
  }
  if (answer === 'abort' && procedure.at === 'pipe') {
    // Aborted: it stays as it is, and only your Start runs it again
    return setRun(ctx, (r) => Object.assign(r, { status: 'aborted', waitingFor: undefined }))
  }
  const name = await yourName(ctx.dir)
  updateState(ctx.dir, (s) => {
    const r = s.pipeRuns[key]
    if (!r?.procedure) return
    if (answer === 'continue') markContinue(r.procedure)
    else if (answer === 'retry') markRetry(r.procedure)
    else if (answer === 'skip') markSkip(r.procedure)
    else markAbortedAtConfirm(r.procedure, name)
    r.status = 'running'
    delete r.waitingFor
  })
  emit({ type: 'endeavor', project: ctx.dir, root: ctx.root })
  void proceed(ctx)
}

export async function answerPipeStep(dir: string, pipeId: string, unit: string, answer: 'continue' | 'retry' | 'skip' | 'abort') {
  return answerStep(await runContext(dir, pipeId, unit), answer)
}

/**
 * Override (planning/rules.md, When review fails): a rule that escalated counts as passed on this
 * unit until the approval lands, which records it as a `B-aide-Override:` trailer. Your reason
 * goes into the conversation, and the agent carries on.
 */
export async function overrideRule(dir: string, pipeId: string, unit: string, rule: string, reason: string) {
  const why = reason.trim()
  if (!why) throw new Error('Say why you override it: the reason is kept on the approval.')
  const key = runKey(pipeId, unit)
  const record = readState(dir).pipeRuns[key]
  if (!record?.escalated?.includes(rule)) throw new Error(`${rule} hasn't escalated here.`)
  if (isRunning(dir, key) || record.status === 'running') throw new Error('Wait for the run to finish its turn.')
  const ctx = await runContext(dir, pipeId, unit)
  updateState(dir, (s) => {
    const r = s.pipeRuns[key]
    if (!r) return
    r.overrides = [...(r.overrides ?? []).filter((o) => o.rule !== rule), { rule, reason: why }]
    r.escalated = (r.escalated ?? []).filter((n) => n !== rule)
  })
  const name = await yourName(dir)
  appendTurn(dir, ctx.tree, unit, pipeId, { name: 'B-aide', text: `${name} overrode \`${rule}\` on this unit: it counts as passed until ${ctx.context.name}’s approval lands, and the approval records the override.` })
  appendTurn(dir, ctx.tree, unit, pipeId, { name, text: why })
  await launch(ctx, { kind: 'reply' })
}

/** Every pipe that starts automatically and whose wait is now met, on every unit of the root. */
export async function autoStart(dir: string, root: string) {
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const pipeline = await rootPipeline(dir, root, tree, files)
  if (!pipeline.snapshot || !pipeline.state) return
  for (const start of pipeline.state.starts) {
    const step = pipeline.snapshot.pipes.find((p) => p.id === start.pipe)
    // Sign-off is built in and runs from chunk 8: until then it doesn't start by itself
    if (!start.startable || step?.starts !== 'automatically' || step.id === SIGN_OFF) continue
    await startPipe(dir, start.pipe, start.unit, undefined, 'auto').catch((error: unknown) => {
      console.error(`Couldn't start ${start.pipe} on ${start.unit}:`, error)
      couldntStart(dir, start.pipe, start.unit, error)
    })
  }
}

onLanded(autoStart)

// Messages you sent while a run went: your turns, then its next run
onQueued('pipe', async (job, messages) => {
  const pipe = job.pipe!
  updateState(job.dir, (s) => {
    const run = s.runs[job.for]
    if (run) run.queued = []
  })
  const ctx = await runContext(job.dir, pipe.id, pipe.unit)
  const name = await yourName(job.dir)
  for (const text of messages) appendTurn(job.dir, ctx.tree, pipe.unit, pipe.id, { name, text })
  const record = readState(job.dir).pipeRuns[job.for]
  await launch(ctx, record?.waitingFor === 'accept' ? { kind: 'declined' } : { kind: 'reply' })
})

// ---- A node's card: which run or start a press on it means ----

/** The run on a node the card acts on, and the manual starts your press would make there, from its strip and starts. */
async function onNode(dir: string, id: string) {
  const root = rootOf(id)
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const pipeline = await rootPipeline(dir, root, tree, files)
  const run = pipeline.state ? cardRun(pipeline.state, id) : undefined
  const starts = (pipeline.state?.starts ?? []).filter((s) => s.at === id && s.pressable)
  return { run, starts, snapshot: pipeline.snapshot }
}

/**
 * Your message on a node's card: your reply to a run waiting on you or paused, your Decline of an
 * offer, queued for a run going, or else the Start of the earliest manual pipe your press works for.
 */
export async function nodeMessage(dir: string, id: string, text: string) {
  const { run, starts, snapshot } = await onNode(dir, id)
  if (run?.unit) {
    const record = readState(dir).pipeRuns[runKey(run.pipe, run.unit)]
    if (record?.procedure?.at === 'pipe' || record?.problem) throw new Error('A mechanical pipe takes no messages: answer it with its buttons.')
    if (run.state === 'waiting' && run.waitingFor === 'continue') throw new Error('Continue or Abort its confirm step first.')
    if (run.state === 'waiting' && run.waitingFor === 'accept') return declineOffer(dir, run.pipe, run.unit, text)
    return replyToRun(dir, run.pipe, run.unit, text)
  }
  // A mechanical pipe takes no message: your words start the earliest agent pipe your press works for
  const start = starts.find((s) => snapshot?.pipes.find((p) => p.id === s.pipe)?.kind !== 'mechanical')
  if (!start) throw new Error('Nothing on this node takes a message now.')
  if (!text.trim()) throw new Error('Write a message first.')
  return startPipe(dir, start.pipe, start.unit, text, 'you')
}

/** Start <pipe> on a node, with no message. */
export async function nodeStart(dir: string, id: string, pipeId: string) {
  const start = (await onNode(dir, id)).starts.find((s) => s.pipe === pipeId)
  if (!start) throw new Error(`${pipeId} can't start here now.`)
  return startPipe(dir, pipeId, start.unit, undefined, 'you')
}

export async function nodeAccept(dir: string, id: string) {
  const { run } = await onNode(dir, id)
  if (!run?.unit || run.waitingFor !== 'accept') throw new Error('Nothing here is waiting for your Accept.')
  return acceptOffer(dir, run.pipe, run.unit)
}

export async function nodeRetry(dir: string, id: string) {
  const { run } = await onNode(dir, id)
  if (!run?.unit) throw new Error('Nothing here to retry.')
  return retryRun(dir, run.pipe, run.unit)
}

/** Continue, Skip step or Abort on a node's mechanical step (Retry step is `nodeRetry`). */
export async function nodeStep(dir: string, id: string, answer: 'continue' | 'skip' | 'abort') {
  const { run } = await onNode(dir, id)
  if (!run?.unit) throw new Error('Nothing here is waiting for that.')
  return answerPipeStep(dir, run.pipe, run.unit, answer)
}

export async function nodeOverride(dir: string, id: string, rule: string, reason: string) {
  const { run } = await onNode(dir, id)
  if (!run?.unit) throw new Error('Nothing here to override.')
  return overrideRule(dir, run.pipe, run.unit, rule, reason)
}

export async function nodeStop(dir: string, id: string) {
  const { run } = await onNode(dir, id)
  if (run?.unit) stopPipeRun(dir, run.pipe, run.unit)
}

/** A new root's first message starts its first pipe, when it has a pipeline. */
export async function startFirstPipe(dir: string, root: string, message: string) {
  const { starts } = await onNode(dir, root)
  const start = starts[0]
  if (start) await startPipe(dir, start.pipe, start.unit, message, 'you')
}
