import { createHash } from 'node:crypto'
import type { DialogueTurn } from '../../shared/api-types'
import { cardRun, unitTop, type PipeStart } from '../../shared/node-state'
import { agenticRulesFor, SIGN_OFF, type AgentPipe, type MechanicalPipe, type SignOffPipe } from '../../shared/pipeline'
import { emit } from '../events'
import { git, gitMaybe, lines, revParse, showFile } from '../git'
import { readState, runKey, updateState, type PipeRunRecord } from '../state'
import { parseTree, rootOf, type Tree } from '../endeavors/format'
import { approvalsOn, rootPipeline, stateBranch } from '../endeavors/states'
import { appendTurn, artifactPath, completeBranch, endeavorBranch, endeavorWorktree, readConversation, readRootFiles, unitWorktree, yourName } from '../endeavors/store'
import { ensureUnitWorktree, integrate } from './unit-worktree'
import { closedConversation, concernUnits, fileChange, nodeChanges, type ThrownConcern } from './concerns'
import { fill, loadPrompt, templateParts } from '../agents/prompts'
import { agentName, clearRun, isRunning, onQueued, queueMessage, runAgent, stopRun, type AgentJob, type PipeContext } from '../agents/sessions'
import { landApproval, onLanded, previewApproval, TipMovedError } from './approvals'
import { acceptSignOff, overrideSignOff, prepareSignOff, proceedSignOff, signOffReady } from './sign-off'
import { readCatalog } from './catalog'
import { approvalDraft, failedExit, offerThrough, passOffer, stepContext, unitBase, type ExitRun, type OfferResult } from './exit'
import { advance, markAbortedAtConfirm, markContinue, markRetry, markSkip, mechanicalRulesFor, planProcedure, stepsGoing, stopStep } from './mechanical'
import { pipeBreadcrumb, pipeTools, unitTreeText } from './tools'
import { pipeVersion } from '../pipes/store'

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

/** `note`: B-aide's own message, said as is: a redo's, a resumed thrower's, a concern's target's (chunk 7); `fresh` never resumes a session. */
type Trigger = { kind: 'start'; message: boolean } | { kind: 'reply' } | { kind: 'declined' } | { kind: 'retry' } | { kind: 'exit-failed'; text: string } | { kind: 'note'; text: string; fresh?: boolean }

/** A pipe's run as code needs it: the pipe's file, its place in the snapshot, the unit, and where it works. */
type RunContext = {
  dir: string
  root: string
  pipe: AgentPipe | MechanicalPipe | SignOffPipe
  context: PipeContext
  settings: Parameters<typeof pipeTools>[0]
  index: number
  /** Where it works: a consolidated unit's own worktree, else the root's. */
  worktree: string
  /** Its worktree's key: the unit, or a redo's own beside a paused thrower (`<unit>+<pipe>`). */
  space: string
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
  if (!tree.nodes.has(unitTop(unit))) throw new Error(`No node ${unitTop(unit)}.`)
  // After the merge there's no endeavor worktree: a pipe there works in its unit's own, detached at complete
  const signedOff = !(await revParse(dir, endeavorBranch(root)))
  if (!signedOff && !endeavorWorktree(dir, root)) throw new Error(`${root} has no endeavor worktree.`)
  if (signedOff && !unit.includes('@')) throw new Error(`${root} is signed off: only pipes after the merge run on it.`)
  // A consolidated unit works in a worktree of its own, forked at its first run (decided 2026-12-09);
  // a run beside a paused thrower that holds it gets one of its own, off the tip (decided 2026-12-10)
  const state = readState(dir)
  let space = state.pipeRuns[runKey(pipeId, unit)]?.space
  if (!space && starting && unit.includes('@')) {
    const held = Object.values(state.pipeRuns).some((r) => r.unit === unit && r.pipe !== pipeId && r.status === 'paused')
    space = held && unitWorktree(dir, unit) ? `${unit}+${pipeId}` : unit
  }
  space ??= unit
  const worktree = unit.includes('@') ? (starting ? await ensureUnitWorktree(dir, space) : unitWorktree(dir, space)) : endeavorWorktree(dir, root)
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
    space,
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
  if (pipe.kind === 'mechanical') throw new Error(`${context.name} is a mechanical pipe: it has no agent.`)
  const signOff = pipe.kind === 'sign-off'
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
    const yours = trigger.kind !== 'retry' && trigger.kind !== 'exit-failed' && trigger.kind !== 'note' && !(trigger.kind === 'start' && !trigger.message) && last?.who === 'you' ? last : undefined
    return { earlier: yours ? turns.slice(0, -1) : turns, yours }
  }
  const message = (parts: Record<string, string>, yours: DialogueTurn | undefined) => {
    if (trigger.kind === 'retry') return fill(parts['5d'] ?? '', { name })
    if (trigger.kind === 'exit-failed' || trigger.kind === 'note') return trigger.text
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
    // Sign-off's agent has B-aide's base prompt, fixed (pipeline.md, Sign-off's rules)
    system: signOff ? [loadPrompt('pipe'), loadPrompt('sign-off')] : [loadPrompt('pipe'), ctx.settings.nodePipe ? loadPrompt('pipe.node') : '', ctx.settings.consolidated ? loadPrompt('pipe.unit') : '', pipe.prompt],
    rules: agenticRulesFor(pipe.id, catalog),
    model: pipe.model,
    effort: pipe.effort,
    builtInTools: signOff ? ['Read', 'Grep', 'Glob', 'Bash'] : pipe.tools,
    claudeMd: true,
    maxTurns: Math.min(pipe.maxTurns.cap, pipe.maxTurns.base + pipe.maxTurns.perNode * context.nodes.length),
    tools: pipeTools(ctx.settings),
    pipeVersion: () => readState(dir).pipeRuns[key]?.pipeVersion,
    // A Start is a new run on the unit as its files are now: a warm session from an earlier run would carry its stale context (found 2026-12-10)
    forceFresh: editedByHand || trigger.kind === 'start' || (trigger.kind === 'note' && Boolean(trigger.fresh)),
    fresh: async () => {
      // The pipe version this session's system text is built from (chunk 11)
      const version = signOff ? undefined : await pipeVersion(dir, pipe.id)
      updateState(dir, (s) => {
        const r = s.pipeRuns[key]
        if (r && version) r.pipeVersion = version
      })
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
      const out = [fill(parts['1'] ?? '', values), ...(gathers && !signOff ? [fill(parts['1b'] ?? '', values)] : []), fill(parts['2'] ?? '', values)]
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
      const concern = session.turn.concern as ThrownConcern | undefined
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
      // The thrower is paused now: its concern goes to the target
      if (concern?.pausedOn) await deliverConcern(dir, key, concern)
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
    if (ctx.space !== ctx.context.unit) r.space = ctx.space
    if (ctx.start?.redo) r.redo = true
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
    else s.pipeRuns[key] = { pipe: ctx.pipe.id, unit: ctx.context.unit, root: ctx.root, nodes: ctx.context.nodes, status: 'running', base, ...(ctx.space !== ctx.context.unit ? { space: ctx.space } : {}), ...(ctx.start?.redo ? { redo: true } : {}) }
  })
}

const exitRunOf = (ctx: RunContext): ExitRun => ({
  dir: ctx.dir,
  root: ctx.root,
  worktree: ctx.worktree,
  port: readState(ctx.dir).worktrees[ctx.context.unit.includes('@') ? ctx.space : ctx.root]?.port,
  space: ctx.space,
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
    if (ctx.pipe.kind === 'sign-off') {
      if (message) throw new Error('Sign-off takes no message.')
      return void (await prepareSignOff(dir, ctx.root))
    }
    if (ctx.pipe.kind === 'mechanical') {
      if (message) throw new Error(`${ctx.context.name} is a mechanical pipe: it takes no message.`)
      await startMechanical(ctx)
      return
    }
    if (message) appendTurn(dir, ctx.tree, unit, pipeId, { name: await yourName(dir), text: message })
    // A redo after a concern: its earlier work and what changed upstream, in a fresh session (it may work in a worktree of its own)
    if (start.redo && !message) return await launch(ctx, { kind: 'note', text: await redoText(ctx), fresh: true })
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
  if (pipeId === SIGN_OFF) return acceptSignOff(dir, rootOf(unit))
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
  if (pipeId === SIGN_OFF) return void (await prepareSignOff(dir, rootOf(unit)))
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
  // On a consolidated unit its steps run on the work as the endeavor branch has it now (found 2026-12-10: a resumed one checked stale code)
  if (ctx.context.unit.includes('@')) {
    const integrated = await integrate(ctx.dir, ctx.space)
    if (integrated.kind === 'conflict') throw new Error(integrated.text.replace(/^Nothing was offered: /, ''))
  }
  updateState(ctx.dir, (s) => void delete s.pipeRuns[key])
  await noteBase(ctx)
  const record = readState(ctx.dir).pipeRuns[key]!
  const catalog = await readCatalog(ctx.dir)
  const procedure = await planProcedure({ worktree: ctx.worktree, base: record.base!, rules: mechanicalRulesFor(ctx.pipe.id, catalog), at: 'pipe' })
  const version = await pipeVersion(ctx.dir, ctx.pipe.id)
  updateState(ctx.dir, (s) => {
    const r = s.pipeRuns[key]
    if (r) Object.assign(r, { status: 'running', procedure, ...(version ? { pipeVersion: version } : {}) })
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
  if (ctx.pipe.kind === 'sign-off' && answer !== 'continue' && answer !== 'abort') throw new Error('Sign-off’s checks have no Retry step or Skip step: a failure sends a fix back.')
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
  if (ctx.pipe.kind === 'sign-off') return void proceedSignOff(ctx.dir, ctx.root)
  void proceed(ctx)
}

export async function answerPipeStep(dir: string, pipeId: string, unit: string, answer: 'continue' | 'retry' | 'skip' | 'abort') {
  return answerStep(await runContext(dir, pipeId, unit), answer)
}

/**
 * Override (planning/rules.md, When a check keeps failing): a rule that escalated counts as passed on this
 * unit until the approval lands, which records it as a `B-aide-Override:` trailer. Your reason
 * goes into the conversation, and the agent carries on.
 */
export async function overrideRule(dir: string, pipeId: string, unit: string, rule: string, reason: string) {
  const why = reason.trim()
  if (!why) throw new Error('Say why you override it: the reason is kept on the approval.')
  if (pipeId === SIGN_OFF && readState(dir).pipeRuns[runKey(pipeId, unit)]?.status !== 'running') return overrideSignOff(dir, rootOf(unit), rule, why)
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

/**
 * Change rule, saved (decided 2026-12-10, chunk 9): the escalated run's count for the rule starts
 * again, a line naming the commit goes into its conversation, and it carries on at once. Its next
 * offer reads the rule from `complete`'s tip, so it runs the rule as saved. Sign-off prepares again.
 */
export async function onRuleSaved(dir: string, pipeId: string, unit: string, rule: string, commit: string | null, what: string) {
  const key = runKey(pipeId, unit)
  const record = readState(dir).pipeRuns[key]
  if (!record) return
  updateState(dir, (s) => {
    const r = s.pipeRuns[key]
    if (!r) return
    if (r.failures) delete r.failures[rule]
    r.escalated = (r.escalated ?? []).filter((n) => n !== rule)
  })
  if (pipeId === SIGN_OFF) {
    void prepareSignOff(dir, rootOf(unit))
    return
  }
  if (isRunning(dir, key) || record.status === 'running') return
  const ctx = await runContext(dir, pipeId, unit)
  const name = await yourName(dir)
  const diff = commit ? await gitMaybe(dir, ['show', '--format=', commit]) : null
  appendTurn(dir, ctx.tree, unit, pipeId, {
    name: 'B-aide',
    text: `${name} ${what} \`${rule}\` with the legislator${commit ? ` (commit ${commit.slice(0, 7)} on \`${await completeBranch(dir)}\`)` : ''}, and its count starts again. Your next offer runs the rules as they are now.${diff ? `\n\n\`\`\`diff\n${diff.trim()}\n\`\`\`` : ''}`,
  })
  await launch(ctx, { kind: 'note', text: `${name} ${what} \`${rule}\` with the legislator; your conversation has its diff. Your mechanical rules are read again at your next offer, so offer again once your work is ready for it.` })
}

/**
 * Change <pipe> pipe, saved (decided 2026-12-10, chunk 11): the run restarts fresh by itself, its
 * work kept, so the new prompt, tools and model apply. B-aide writes a turn with the commit and
 * `pipe.md`'s diff, and the escalated rules' counts start again.
 */
export async function onPipeSaved(dir: string, pipeId: string, unit: string, commit: string | null) {
  const key = runKey(pipeId, unit)
  const record = readState(dir).pipeRuns[key]
  if (!record) return
  updateState(dir, (s) => {
    const r = s.pipeRuns[key]
    if (!r) return
    for (const rule of r.escalated ?? []) if (r.failures) delete r.failures[rule]
    r.escalated = []
  })
  if (isRunning(dir, key) || record.status === 'running') return
  const ctx = await runContext(dir, pipeId, unit)
  const name = await yourName(dir)
  const diff = commit ? await gitMaybe(dir, ['show', '--format=', commit, '--', `b-aide/pipes/${pipeId}/pipe.md`]) : null
  appendTurn(dir, ctx.tree, unit, pipeId, {
    name: 'B-aide',
    text: `${name} changed ${ctx.context.name}'s pipe with the plumber${commit ? ` (commit ${commit.slice(0, 7)} on \`${await completeBranch(dir)}\`)` : ''}. The run restarts fresh with the pipe as saved; its work is kept, and the escalated counts start again.${diff?.trim() ? `\n\n\`\`\`diff\n${diff.trim()}\n\`\`\`` : ''}`,
  })
  await launch(ctx, { kind: 'note', fresh: true, text: `${name} changed your pipe (its instructions are new: you're starting fresh) after your rules escalated; your conversation has the diff. Your work so far is in your worktree. Carry on from it, and offer again once it's ready.` })
}

/** Change <pipe> pipe, cancelled: the run is told, and stays escalated. */
export async function onPipeChangeCancelled(dir: string, pipeId: string, unit: string) {
  if (!readState(dir).pipeRuns[runKey(pipeId, unit)]) return
  const ctx = await runContext(dir, pipeId, unit)
  appendTurn(dir, ctx.tree, unit, pipeId, { name: 'B-aide', text: `${await yourName(dir)} cancelled the change to ${ctx.context.name}'s pipe: it stays as it was, and this run stays escalated.` })
  emit({ type: 'endeavor', project: dir, root: ctx.root })
}

/** Change rule, cancelled: the run is told, and stays escalated. */
export async function onRuleChangeCancelled(dir: string, pipeId: string, unit: string, rule: string) {
  if (pipeId === SIGN_OFF || !readState(dir).pipeRuns[runKey(pipeId, unit)]) return
  const ctx = await runContext(dir, pipeId, unit)
  appendTurn(dir, ctx.tree, unit, pipeId, { name: 'B-aide', text: `${await yourName(dir)} cancelled the change to \`${rule}\`: it stays as it was, and this run stays escalated.` })
  emit({ type: 'endeavor', project: dir, root: ctx.root })
}

/** Every pipe that starts automatically and whose wait is now met, on every unit of the root. */
export async function autoStart(dir: string, root: string) {
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const pipeline = await rootPipeline(dir, root, tree, files)
  if (!pipeline.snapshot || !pipeline.state) return
  for (const start of pipeline.state.starts) {
    const step = pipeline.snapshot.pipes.find((p) => p.id === start.pipe)
    // A redo starts by itself whatever its Starts says (decided 2026-12-07)
    if (!start.startable || (step?.starts !== 'automatically' && !start.redo)) continue
    await startPipe(dir, start.pipe, start.unit, undefined, 'auto').catch((error: unknown) => {
      console.error(`Couldn't start ${start.pipe} on ${start.unit}:`, error)
      couldntStart(dir, start.pipe, start.unit, error)
    })
  }
  // Paused throwers whose concern is settled carry on
  for (const resume of pipeline.state.resumes) {
    await resumeRun(dir, resume.pipe, resume.unit).catch((error: unknown) => console.error(`Couldn't resume ${resume.pipe} on ${resume.unit}:`, error))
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
    if (run.pipe === SIGN_OFF && !readState(dir).dialogueSessions[`pipe:${runKey(run.pipe, run.unit)}`]) throw new Error('Sign-off has no agent to read your words: Sign off, or Decline and pick where to send it back.')
    if (run.state === 'waiting' && run.waitingFor === 'continue') throw new Error('Continue or Abort its confirm step first.')
    if (run.state === 'waiting' && run.waitingFor === 'accept') {
      if (snapshot?.pipes.find((p) => p.id === run.pipe)?.kind !== 'agent') throw new Error('This pipe has no agent to read your words: Decline it and pick where to send it back.')
      return declineOffer(dir, run.pipe, run.unit, text)
    }
    // A thrower paused on its concern resumes by itself once the concern is settled (chunk 7)
    if (run.state === 'paused' && record?.concern) throw new Error(`${snapshot?.pipes.find((p) => p.id === run.pipe)?.name ?? run.pipe} is paused on its concern; it carries on by itself once that’s settled.`)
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

/** Decline on a pipe with no agent: sent back, as a concern, to the earlier pipe you pick. */
export async function nodeSendBack(dir: string, id: string, targetPipe: string, nodes: string[], text: string) {
  const { run } = await onNode(dir, id)
  if (!run?.unit || (run.waitingFor !== 'accept' && !(run.pipe === SIGN_OFF && run.waitingFor === 'reply'))) throw new Error('Nothing here is waiting for your Accept.')
  return declineAsConcern(dir, run.pipe, run.unit, targetPipe, nodes, text)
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

/**
 * Mark <pipe> done (decided 2026-12-10): on an aborted pipe after the merge, you shipped it by
 * hand. Its approval lands on `complete` with no changes and `B-aide-Marked: <you>`; no step runs.
 */
export async function markDone(dir: string, id: string, pipeId: string) {
  const root = rootOf(id)
  if (await revParse(dir, endeavorBranch(root))) throw new Error('Mark done is only for a pipe after the merge.')
  const run = Object.values(readState(dir).pipeRuns).find((r) => r.root === root && r.pipe === pipeId && r.status === 'aborted')
  if (!run) throw new Error(`${pipeId} isn’t aborted on ${root}.`)
  const worktree = await ensureUnitWorktree(dir, run.space ?? run.unit)
  // Nothing of the aborted run's lands: the approval is a record, not work
  await git(worktree, ['reset', '--quiet', '--hard', (await revParse(dir, await completeBranch(dir)))!])
  await git(worktree, ['clean', '-fdq'])
  const name = await yourName(dir)
  const draft = await approvalDraft(dir, { pipe: pipeId, unit: run.unit, nodes: run.nodes }, `Marked done by ${name}: none of its steps ran here.`, '', false)
  await landApproval({ ...draft, alreadyCurrent: false, trailers: [`B-aide-Marked: ${name}`] })
}

/** A new root's first message starts its first pipe, when it has a pipeline. */
export async function startFirstPipe(dir: string, root: string, message: string) {
  const { starts } = await onNode(dir, root)
  const start = starts[0]
  if (start) await startPipe(dir, start.pipe, start.unit, message, 'you')
}

// ---- Concerns, redo and resume (planning/pipeline-build.md, chunk 7) ----

/**
 * The thrower is paused: its concern is recorded (with the endeavor tip, what changed is diffed
 * from there), and the target's run starts on each unit with the reason as its message (decided
 * 2026-12-10), unless the count reached the escalation threshold, when it waits on your reply.
 * A mechanical target runs its steps again.
 */
export async function deliverConcern(dir: string, throwerKey: string, concern: ThrownConcern) {
  const record = readState(dir).pipeRuns[throwerKey]
  if (!record) return
  // A fix that started at Sign-off works with complete merged in, however far back it's passed (decided 2026-12-10)
  const fromSignOff = Boolean(concern.input && (record.pipe === SIGN_OFF || record.fromSignOff))
  const at = await revParse(dir, endeavorBranch(record.root))
  updateState(dir, (s) => {
    const r = s.pipeRuns[throwerKey]
    if (!r) return
    r.status = 'paused'
    r.pausedOn = concern.pausedOn
    delete r.waitingFor
    r.concern = { pipe: concern.pipe, units: concern.units, nodes: concern.nodes, reason: concern.reason, at: at ?? '', ...(concern.input ? { input: true } : {}) }
  })
  emit({ type: 'endeavor', project: dir, root: record.root })
  if (concern.escalated) return
  const name = await yourName(dir)
  for (const unit of concern.units) {
    const key = runKey(concern.pipe, unit)
    if (isRunning(dir, key)) continue // it reads the reason with its next turn
    // A target with no run going starts a new one: fresh, as a Start is
    const fresh = !readState(dir).pipeRuns[key]
    try {
      if (concern.input) {
        updateState(dir, (s) => {
          s.pipeRuns[key] = { ...(s.pipeRuns[key] ?? { pipe: concern.pipe, unit, root: record.root, nodes: [], status: 'running' }), input: true, ...(fromSignOff ? { fromSignOff: true } : {}) }
        })
      }
      const ctx = await runContext(dir, concern.pipe, unit, true)
      if (ctx.space !== unit) updateState(dir, (s) => void (s.pipeRuns[key] && (s.pipeRuns[key]!.space = ctx.space)))
      if (ctx.pipe.kind === 'mechanical' && concern.input) {
        // A mechanical pipe can't judge a fix: it passes it straight on, and runs its steps on the way back (decided 2026-12-10)
        await passOn(ctx, key, concern)
        continue
      }
      if (ctx.pipe.kind === 'mechanical') {
        void startMechanical(ctx).catch((error: unknown) => couldntStart(dir, concern.pipe, unit, error))
        continue
      }
      if (fromSignOff) await takeComplete(ctx, key)
      const text = fill(templateParts('pipe.first-message')['9'] ?? '', { thrower: concern.by, name })
      void launch(ctx, { kind: 'note', text, fresh }).catch((error: unknown) => couldntStart(dir, concern.pipe, unit, error))
    } catch (error) {
      couldntStart(dir, concern.pipe, unit, error)
    }
  }
}

/**
 * A mechanical pipe given a concern that brings its own input passes it to the pipe before it,
 * pausing as that concern's thrower; it resumes (its steps run again) once the fix has landed.
 */
async function passOn(ctx: RunContext, key: string, concern: ThrownConcern) {
  const previous = ctx.settings.snapshot.pipes[ctx.index - 1]
  if (!previous || previous.appliesTo === 'node') throw new Error(`${ctx.context.name} is mechanical and can’t fix this, and there’s no pipe before it that takes a fix of its own: decline and send it back yourself.`)
  const text = `**Passed on by ${ctx.context.name}** (a mechanical pipe can’t judge it): ${concern.reason}`
  appendTurn(ctx.dir, ctx.tree, ctx.context.unit, previous.id, { name: 'B-aide', text })
  updateState(ctx.dir, (s) => {
    const r = s.pipeRuns[key]
    if (r) Object.assign(r, { status: 'paused', nodes: [], space: ctx.space })
  })
  await deliverConcern(ctx.dir, key, { ...concern, pipe: previous.id, by: `${concern.by}, passed on by ${ctx.context.name},` })
}

/** A fix from Sign-off: its worktree takes `complete` in first (the markers left on a conflict), and its approval keeps that commit as a parent. */
async function takeComplete(ctx: RunContext, key: string) {
  const complete = await completeBranch(ctx.dir)
  const tip = (await revParse(ctx.dir, complete))!
  if ((await gitMaybe(ctx.worktree, ['merge-base', '--is-ancestor', tip, 'HEAD'])) !== null) return
  await gitMaybe(ctx.worktree, ['-c', 'user.name=B-aide', '-c', 'user.email=noreply@b-aide.local', 'merge', '--no-ff', '--no-edit', '--no-verify', '-m', `Merge ${complete} into ${ctx.context.unit} for Sign-off's fix`, tip])
  updateState(ctx.dir, (s) => {
    const r = s.pipeRuns[key]
    if (r) r.mergedComplete = tip
  })
}

/** Sign-off's agent, when agentic rules are attached: it reads the merged result against them, then offers or throws a concern (pipeline.md, Sign-off's rules). */
export async function launchSignOffAgent(dir: string, root: string, text: string) {
  const ctx = await runContext(dir, SIGN_OFF, `${root}@${SIGN_OFF}`)
  await runAgent(await pipeJob(ctx, { kind: 'note', text, fresh: true }), 'auto')
}

/** Sign-off's agent offered: Sign-off is ready for your Sign off, its verdict as the report's summary. */
export const signOffOffered = (dir: string, root: string, summary: string) => signOffReady(dir, root, summary)

/** The paused thrower a redo of this pipe on this unit is for: its target is earlier, it's later, and it holds the unit's nodes. */
function throwerFor(ctx: RunContext): PipeRunRecord | undefined {
  const order = ctx.settings.snapshot.pipes.map((p) => p.id)
  return Object.values(readState(ctx.dir).pipeRuns).find(
    (r) =>
      r.root === ctx.root &&
      r.status === 'paused' &&
      r.concern &&
      order.indexOf(r.concern.pipe) < ctx.index &&
      ctx.index < order.indexOf(r.pipe) &&
      (r.unit === ctx.context.unit || r.nodes.some((n) => ctx.start?.nodes.includes(n))),
  )
}

const pipeName = (ctx: RunContext, id: string) => ctx.settings.snapshot.pipes.find((p) => p.id === id)?.name ?? id

/** Where a concern was thrown, in words: its nodes' titles, or the unit's top. */
const concernWhere = (ctx: RunContext, concern: NonNullable<PipeRunRecord['concern']>) =>
  concern.nodes.length ? concern.nodes.map((n) => ctx.tree.nodes.get(n)?.title ?? n).join(', ') : `${ctx.tree.nodes.get(unitTop(concern.units[0] ?? ''))?.title ?? concern.units[0]}`

/** A redo's message (part 7): its earlier work as it last approved it, and what changed upstream since. */
async function redoText(ctx: RunContext): Promise<string> {
  const { dir, root } = ctx
  const thrower = throwerFor(ctx)
  const tip = (await revParse(dir, endeavorBranch(root)))!
  const approvals = await approvalsOn(dir, await stateBranch(dir, root), root)
  const last = approvals.find((a) => a.pipe === ctx.pipe.id && a.unit === ctx.context.unit)
  const from = last?.commit ?? thrower?.concern?.at ?? tip
  let earlier = 'Your earlier work is the unit as it stands in your worktree.'
  if (ctx.context.unit.includes('@')) {
    const file = last ? await showFile(dir, last.commit, ctx.artifact) : null
    if (file !== null) earlier = `Your earlier artifact, \`${ctx.artifact}\`, as you last approved it (your worktree holds it as it is now):\n\n${file}`
  }
  const changes = [await nodeChanges(dir, root, from, tip, ctx.start?.nodes ?? ctx.context.nodes), ctx.context.unit.includes('@') ? await fileChange(dir, from, tip, ctx.artifact) : '']
    .filter(Boolean)
    .join('\n\n')
  return fill(templateParts('pipe.first-message')['7'] ?? '', {
    thrower: thrower ? pipeName(ctx, thrower.pipe) : 'A later pipe',
    target: thrower?.concern ? pipeName(ctx, thrower.concern.pipe) : 'an earlier pipe',
    where: thrower?.concern ? concernWhere(ctx, thrower.concern) : 'its nodes',
    name: await yourName(dir),
    earlier,
    changes: changes || '(Nothing in the nodes’ text changed.)',
  })
}

/**
 * A paused thrower carries on (decided 2026-12-10): its batch grows to its unit's nodes as they
 * are now, a consolidated unit's worktree takes the endeavor tip in at once, and its message
 * (part 8) has the conversations that settled its concern and what changed since it threw it. A
 * mechanical thrower runs its steps again.
 */
export async function resumeRun(dir: string, pipeId: string, unit: string) {
  const key = runKey(pipeId, unit)
  const guard = `${dir}|${key}|resume`
  if (busy.has(guard)) return
  const record = readState(dir).pipeRuns[key]
  if (!record?.concern || record.status !== 'paused') return
  busy.add(guard)
  try {
    const concern = record.concern
    // Sign-off prepares again from the top once its fix has landed
    if (pipeId === SIGN_OFF) {
      updateState(dir, (s) => {
        const r = s.pipeRuns[key]
        if (r) delete r.concern
      })
      return void (await prepareSignOff(dir, rootOf(unit)))
    }
    const ctx = await runContext(dir, pipeId, unit)
    if (ctx.pipe.kind === 'mechanical') return await startMechanical(ctx)
    const nodes = ctx.start?.nodes.length ? ctx.start.nodes : record.nodes
    const grown = nodes.filter((n) => !record.nodes.includes(n))
    let conflict = ''
    if (unit.includes('@')) {
      const integrated = await integrate(dir, ctx.space)
      if (integrated.kind === 'conflict') conflict = integrated.text.replace(/^Nothing was offered: /, '')
    }
    const tip = (await revParse(dir, endeavorBranch(ctx.root)))!
    const settled: string[] = []
    for (const u of concern.units) {
      const text = await closedConversation(dir, u, concern.pipe, concern.at)
      if (text) settled.push(`${pipeName(ctx, concern.pipe)}’s conversation on ${ctx.tree.nodes.get(unitTop(u))?.title ?? u}, as its approval closed it:\n\n<conversation>\n${text.trim()}\n</conversation>`)
    }
    const changes = [
      await nodeChanges(dir, ctx.root, concern.at, tip, nodes),
      unit.includes('@') ? await fileChange(dir, concern.at, tip, ctx.artifact) : '',
      grown.length ? `Your batch has grown by ${grown.map((n) => `${ctx.tree.nodes.get(n)?.title ?? n} (${n})`).join(', ')}: build them too.` : '',
      conflict ? `Taking the endeavor branch into your worktree conflicted: ${conflict}` : '',
    ].filter(Boolean)
    const text = fill(templateParts('pipe.first-message')['8'] ?? '', {
      target: pipeName(ctx, concern.pipe),
      where: concernWhere(ctx, concern),
      settled: settled.join('\n\n') || `${pipeName(ctx, concern.pipe)} approved its work unchanged.`,
      changes: changes.length ? `What changed upstream:\n\n${changes.join('\n\n')}` : 'Nothing upstream changed.',
    })
    updateState(dir, (s) => {
      const r = s.pipeRuns[key]
      if (!r) return
      r.nodes = nodes
      delete r.concern
      delete r.pausedOn
    })
    ctx.context.nodes = nodes
    await launch(ctx, { kind: 'note', text })
  } finally {
    busy.delete(guard)
  }
}

/**
 * Decline on a pipe with no agent (pipeline.md, Left before it's fully designed A, decided
 * 2026-12-10): a concern you throw. You pick the earlier pipe and, optionally, nodes; your words
 * are its reason. The declined pipe pauses as its thrower.
 */
export async function declineAsConcern(dir: string, pipeId: string, unit: string, targetPipe: string, nodes: string[], text: string) {
  const words = text.trim()
  if (!words) throw new Error('Say what to change: your words go to the pipe you send it back to.')
  const key = runKey(pipeId, unit)
  const record = readState(dir).pipeRuns[key]
  // Sign-off waiting on you after an escalation can be sent back too
  if (record?.status !== 'waiting' || (record.waitingFor !== 'accept' && !(pipeId === SIGN_OFF && record.waitingFor === 'reply'))) throw new Error('Nothing is waiting for your Accept there.')
  const ctx = await runContext(dir, pipeId, unit)
  if (ctx.pipe.kind === 'agent') throw new Error(`${ctx.context.name} has an agent: your Decline goes to it.`)
  const step = ctx.settings.snapshot.pipes.find((p) => p.id === targetPipe)
  const at = ctx.settings.snapshot.pipes.findIndex((p) => p.id === targetPipe)
  if (!step || at >= ctx.index) throw new Error(`Pick an earlier pipe than ${ctx.context.name}.`)
  for (const n of nodes) if (!ctx.tree.nodes.has(n)) throw new Error(`No node ${n}.`)
  if (step.appliesTo === 'node' && !nodes.length) throw new Error(`${step.name} works on single nodes: pick the nodes.`)
  const found = await concernUnits(dir, ctx.root, step, nodes, unit)
  if ('problem' in found) throw new Error(found.problem)
  const name = await yourName(dir)
  for (const u of found.units) appendTurn(dir, ctx.tree, u, step.id, { name, text: words })
  await gitMaybe(dir, ['update-ref', '-d', `refs/b-aide/offers/${pipeId}/${unit.replace('@', '/')}`])
  updateState(dir, (s) => {
    const r = s.pipeRuns[key]
    if (r) delete r.offer
  })
  await deliverConcern(dir, key, { pipe: step.id, units: found.units, nodes, reason: words, by: `${name}, declining ${ctx.context.name},`, ...(found.input ? { input: true } : {}), pausedOn: nodes[0] ?? unitTop(found.units[0]!) })
}
