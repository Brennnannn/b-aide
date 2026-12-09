import { unitTop } from '../../shared/node-state'
import { readSettings } from '../config'
import { emit } from '../events'
import { revParse } from '../git'
import { readState, runKey, updateState } from '../state'
import { parseTree, rootOf } from '../endeavors/format'
import { approvalsOn, rootPipeline, stateBranch } from '../endeavors/states'
import { appendTurn, endeavorBranch, loadTree, readRootFiles } from '../endeavors/store'
import { landApproval, previewApproval, type ApprovalDraft } from './approvals'
import { readCatalog } from './catalog'
import { advance, failureText, mechanicalRulesFor, planProcedure, type Outcome, type RuleFailure, type StepContext } from './mechanical'

/**
 * An agent pipe's exit (planning/pipeline-build.md, Agent tools: `offer_approval` "runs the
 * pipe's mechanical rules, whose failures are the result in the same run"), and what an offer
 * that passes them becomes: an approval that lands, or one that waits for your Accept. Also the
 * offer check on a node pipe's own file, and escalation's count (planning/conceptual/pipeline.md,
 * Left before it's fully designed C: per rule, per pipe, per unit).
 */

/** A pipe's run, as the exit and the landing need it. */
export type ExitRun = {
  dir: string
  root: string
  worktree: string
  port?: number
  pipe: { id: string; name: string }
  unit: string
  nodes: string[]
}

export const stepContext = (run: ExitRun): StepContext => ({
  dir: run.dir,
  key: runKey(run.pipe.id, run.unit),
  root: run.root,
  worktree: run.worktree,
  port: run.port,
  pipe: run.pipe.id,
  unit: run.unit,
  nodes: run.nodes,
})

/**
 * The approval a run would make now: its subject (a node pipe's names what the node holds, an
 * Answer or Sections), whether every node already has a current approval by this pipe, and your
 * overrides of its rules.
 */
export async function approvalDraft(dir: string, run: { pipe: string; unit: string; nodes: string[] }, summary: string, agent: string, nodePipe: boolean): Promise<ApprovalDraft> {
  const root = rootOf(run.unit)
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const pipeline = await rootPipeline(dir, root, tree, files)
  const name = pipeline.snapshot?.pipes.find((p) => p.id === run.pipe)?.name ?? run.pipe
  const top = tree.nodes.get(unitTop(run.unit))
  const start = pipeline.state?.starts.find((s) => s.pipe === run.pipe && s.unit === run.unit)
  const subject = nodePipe ? `${top?.children.length ? 'Sections' : 'Answer'}: ${top?.title ?? run.unit}` : `${name}: ${top?.title ?? run.unit}`
  const overrides = readState(dir).pipeRuns[runKey(run.pipe, run.unit)]?.overrides ?? []
  return {
    dir,
    root,
    pipe: { id: run.pipe, name },
    unit: run.unit,
    nodes: run.nodes,
    subject,
    summary,
    agent,
    alreadyCurrent: Boolean(start && start.batch.length === 0),
    ...(overrides.length ? { overrides } : {}),
  }
}

/**
 * What `B_AIDE_BASE` is for a run (planning/rules.md, Command contract, recast for units): for a
 * pipe on the previous pipe's artifact, the commit before that artifact's approval, so the
 * changed files are the artifact's and this run's; otherwise the branch's tip when the run began.
 */
export async function unitBase(dir: string, root: string, previousPipe: string | null, unit: string): Promise<string> {
  if (previousPipe) {
    const approval = (await approvalsOn(dir, await stateBranch(dir, root), root)).find((a) => a.pipe === previousPipe && a.unit === unit)
    const before = approval && (await revParse(dir, `${approval.commit}^`))
    if (before) return before
  }
  const tip = await revParse(dir, endeavorBranch(root))
  if (!tip) throw new Error(`${endeavorBranch(root)} doesn't exist.`)
  return tip
}

/**
 * The offer check on a node pipe's own file (decided 2026-12-09: a check in code, not rules, and
 * never counted): what the tree tools can't stop, since the offer commits the file as it stands.
 */
export async function nodeOfferProblems(dir: string, unit: string): Promise<string[]> {
  const { tree, problems: parse } = await loadTree(dir, rootOf(unit))
  const problems = parse.map((p) => `${p.file} can't be read: ${p.message}. Fix the file by hand or rewrite the node with write_answer.`)
  const node = tree.nodes.get(unitTop(unit))
  if (!node) return [...problems, `This node (${unitTop(unit)}) isn't in its file any more.`]
  if (node.children.length && node.answer !== null)
    problems.push(`${node.title} has both Sections and an Answer. Delete its children with delete_child, or clear the Answer: a node holds one or the other.`)
  if (!node.children.length && !node.answer?.trim()) problems.push(`${node.title} has no Answer and no Sections yet. Write its Answer with write_answer, or split it into Sections with create_child.`)
  for (const id of [node.id, ...node.children]) {
    const at = tree.nodes.get(id)
    for (const dep of at?.dependsOn ?? []) {
      const exists = rootOf(dep) === tree.rootId ? tree.nodes.has(dep) : (await loadTree(dir, rootOf(dep))).tree.nodes.has(dep)
      if (!exists) problems.push(`${at!.title} depends on ${dep}, which doesn't exist (deleted?). Change its depends_on with ${id === node.id ? 'write_answer' : 'update_child'}.`)
    }
  }
  return problems
}

/** The escalation threshold (`escalateAfter`, Settings > General). */
const threshold = () => Math.max(1, Number.parseInt(readSettings().escalateAfter, 10) || 3)

/**
 * Counts one failure per failed rule (each time a failure is handed back to the agent), and
 * returns the rules at or past the threshold: they ask you, now and on every later failure
 * (planning/rules.md, Escalation threshold). The count runs until this pipe's approval of the
 * unit lands.
 */
export function countFailures(dir: string, key: string, failures: RuleFailure[]): { rule: string; count: number }[] {
  const reached: { rule: string; count: number }[] = []
  updateState(dir, (s) => {
    const record = s.pipeRuns[key]
    if (!record) return
    record.failures ??= {}
    for (const f of failures) {
      const count = (record.failures[f.rule] ?? 0) + 1
      record.failures[f.rule] = count
      if (count >= threshold()) reached.push({ rule: f.rule, count })
    }
    if (reached.length) record.escalated = [...new Set([...(record.escalated ?? []), ...reached.map((r) => r.rule)])]
  })
  return reached
}

/** Starts the exit: plans the pipe's mechanical rules (read now, from `complete`'s tip) on the run's record, then runs them. */
export async function runExit(run: ExitRun, summary: string): Promise<Outcome> {
  const key = runKey(run.pipe.id, run.unit)
  const record = readState(run.dir).pipeRuns[key]
  if (!record) throw new Error('This run has no record.')
  const catalog = await readCatalog(run.dir)
  const base = record.base ?? (await unitBase(run.dir, run.root, null, run.unit))
  const procedure = await planProcedure({
    worktree: run.worktree,
    base,
    rules: mechanicalRulesFor(run.pipe.id, catalog),
    at: 'exit',
    summary,
    overrides: record.overrides,
  })
  updateState(run.dir, (s) => {
    const r = s.pipeRuns[key]
    if (r) r.procedure = procedure
  })
  emit({ type: 'endeavor', project: run.dir, root: run.root })
  return advance(stepContext(run))
}

/** An offer that passed its rules: it lands at once, or waits for your Accept, as Approves says. Returns what to tell the agent. */
export async function passOffer(run: ExitRun, summary: string, agent: string, approves: 'you' | 'automatically', nodePipe: boolean): Promise<{ landed: boolean; message: string }> {
  const draft = await approvalDraft(run.dir, { pipe: run.pipe.id, unit: run.unit, nodes: run.nodes }, summary, agent, nodePipe)
  if (approves === 'automatically') {
    const landed = await landApproval(draft)
    return {
      landed: true,
      message: landed.commit
        ? `Approved: ${draft.subject} landed as ${landed.commit.slice(0, 7)}. End your turn.`
        : 'Nothing changed since this pipe last approved this unit, so no approval was needed. End your turn.',
    }
  }
  const preview = await previewApproval(draft)
  updateState(run.dir, (state) => {
    const record = state.pipeRuns[runKey(run.pipe.id, run.unit)]
    if (record) {
      record.offer = {
        summary,
        commit: preview.commit,
        base: preview.base,
        at: new Date().toISOString(),
      }
      record.status = 'waiting'
      record.waitingFor = 'accept'
    }
  })
  emit({ type: 'endeavor', project: run.dir, root: run.root })
  return {
    landed: false,
    message: 'Offered. The user will Accept it, or Decline with their words, which come back to you as your next message. End your turn.',
  }
}

/**
 * Failures at the exit, as the agent hears them: counted toward escalation, and when a rule
 * reaches the threshold, B-aide's turn in the conversation (the rules and their output) and the
 * instruction to ask the user. `escalated` is whether it did.
 */
export async function failedExit(run: ExitRun, failures: RuleFailure[], you: string): Promise<{ text: string; escalated: boolean }> {
  const key = runKey(run.pipe.id, run.unit)
  const reached = countFailures(run.dir, key, failures)
  const head = `Your offer didn’t go through: ${failures.length === 1 ? 'a mechanical rule' : `${failures.length} mechanical rules`} at ${run.pipe.name}’s exit failed. Nothing was committed.`
  if (!reached.length)
    return {
      text: `${head}\n\n${failureText(failures)}\n\nFix what they report, then offer your approval again.`,
      escalated: false,
    }
  const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
  const names = reached.map((r) => `\`${r.rule}\` has failed ${times(r.count)}`).join(', ')
  const { tree } = await loadTree(run.dir, run.root)
  appendTurn(run.dir, tree, run.unit, run.pipe.id, {
    name: 'B-aide',
    text: `${names} at ${run.pipe.name}’s exit on this unit, which reaches the escalation threshold, so this run asks you.\n\n${failureText(failures)}`,
  })
  emit({ type: 'endeavor', project: run.dir, root: run.root })
  return {
    text: `${head}\n\n${failureText(failures)}\n\n${names} at this exit now, which reaches the escalation threshold, so B-aide is asking ${you}. Write ${you} a turn with reply: what keeps failing, what you tried, and what you need from them (guidance, or an override of the rule). Then end your turn: their answer comes back as your next message.`,
    escalated: true,
  }
}
