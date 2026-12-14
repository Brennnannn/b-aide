import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { unitTop } from '../../shared/node-state'
import { advance, AdvanceError, commitMessage, commitTree, git, gitMaybe, lines, revParse, type FileChange } from '../git'
import { readState, runKey, updateState, type PipeRunRecord } from '../state'
import { isNodeFile } from '../endeavors/format'
import { approvalTrailers, readSnapshot, stateBranch } from '../endeavors/states'
import { afterUnitLanding, removeUnitWorktree, workTree } from './unit-worktree'
import { completeBranch, conversationPath, endeavorBranch, endeavorWorktree, ENDEAVORS_DIR, loadTree, notePending, unitWorktree } from '../endeavors/store'

/**
 * Approvals as commits (planning/pipeline-build.md, Approvals: commits with trailers;
 * planning/conceptual/pipeline.md, Integration is part of every approval). An approval is one
 * commit with `B-aide-Pipe:`, `B-aide-Unit:` and one `B-aide-Node:` per node, landed on the
 * branch the pipe works on by compare-and-swap: built on the tip as it is, the ref moved only if
 * the tip hasn't, and built again on the new tip if it has. The run's conversation is committed
 * as it stands just before, and removed by the approval (as a Dialogue's file always was), so
 * `history` can read it back from the approval's parent.
 */

/** What an approval covers and says: the run's pipe and unit, the subject and the manifest. */
export type ApprovalDraft = {
  dir: string
  root: string
  pipe: { id: string; name: string }
  unit: string
  nodes: string[]
  /** The commit's subject: "Answer: Refunds", "Check: Refunds". */
  subject: string
  /** The manifest: the agent's summary. */
  summary: string
  /** The agent whose work it is, for the co-author line. */
  agent: string
  /** Every node already has a current approval by this pipe: an unchanged artifact then makes no approval commit. */
  alreadyCurrent: boolean
  /** Your overrides of its mechanical rules, recorded as `B-aide-Override: <rule> (<reason>)` (rules.md, When a check keeps failing). */
  overrides?: { rule: string; reason: string }[]
  /** Its worktree's key, when it isn't the unit's own (a redo beside a paused thrower). */
  space?: string
  /** A run on a concern's own input (a fix): its approval names no node, so it makes nothing stale. */
  noNodes?: boolean
  /** A fix from Sign-off took `complete` in: its approval lands with that commit as a second parent (decided 2026-12-10). */
  extraParent?: string
  /** More trailers: `B-aide-Marked:` on a Mark done. */
  trailers?: string[]
}

/** `B-aide-Pipe-Version:` (chunk 11): the pipe version the run's session was built from, so the record of how a root ran is kept. */
const versionTrailer = (dir: string, draft: Pick<ApprovalDraft, 'pipe' | 'unit'>) => {
  const version = readState(dir).pipeRuns[runKey(draft.pipe.id, draft.unit)]?.pipeVersion
  return version ? [`B-aide-Pipe-Version: ${version}`] : []
}

/** Folders only the legislator and the plumber change: an approval after the merge may not touch them (decided 2026-12-10). */
export const GUARDED = ['b-aide/rules/', 'b-aide/pipes/', 'b-aide/pipelines/']

/** Where a run's files are: the root's endeavor worktree, or after the merge the unit's own (detached at complete). */
const runWorktree = (draft: Pick<ApprovalDraft, 'dir' | 'root' | 'unit' | 'space'>) => endeavorWorktree(draft.dir, draft.root) ?? unitWorktree(draft.dir, draft.space ?? draft.unit)

/** Landed: the approval commit, or `null` when the artifact was unchanged and made none. */
export type Landed = { commit: string | null; tip: string }

const landedHooks: ((dir: string, root: string) => void | Promise<void>)[] = []
/** Called after every landing, so pipes whose wait is now met can start (the runner registers it). */
export const onLanded = (hook: (dir: string, root: string) => void | Promise<void>) => landedHooks.push(hook)
/** Runs the landing hooks: after an approval lands, or Sign-off's merge into `complete`. */
export const landed = (dir: string, root: string) => {
  for (const hook of landedHooks) void Promise.resolve(hook(dir, root)).catch((error: unknown) => console.error('After a landing', error))
}

/**
 * The files a run in the endeavor worktree commits: what B-aide wrote there under the root's
 * folder and hasn't committed, without other runs' conversations or a plan draft.
 */
function runFiles(dir: string, root: string, worktree: string, conversation: string): string[] {
  const folder = `${ENDEAVORS_DIR}/${root}/`
  return (readState(dir).pending[worktree] ?? []).filter((f) => f.startsWith(folder) && f !== conversation && isNodeFile(path.posix.basename(f)))
}

const contentOf = (worktree: string, rel: string): string | null => {
  const file = path.join(worktree, rel)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

/** A commit whose tree is its parent's: an approval of an artifact that's already on the branch. */
const emptyCommit = async (dir: string, parent: string, message: string) => git(dir, ['commit-tree', `${parent}^{tree}`, '-p', parent, '-F', '-'], { input: message })

/** The endeavor branch moved past what a unit's own worktree has merged: merge it in (and run the rules again) before landing. */
export class TipMovedError extends Error {
  constructor(unit: string) {
    super(`The endeavor branch moved since ${unit}'s worktree last took it in.`)
  }
}

/**
 * After the merge, commits a step brought into the worktree (a sync back, `git merge origin/prod`)
 * that B-aide didn't make: the approval keeps them as a second parent, so `complete` holds what
 * shipped and the next push fast-forwards (planning/conceptual/pipeline.md, Sign-off and publish).
 */
async function foreignHead(dir: string, draft: ApprovalDraft, tip: string, head: string): Promise<string | null> {
  if (await revParse(dir, endeavorBranch(draft.root))) return null
  const authors = lines(await gitMaybe(dir, ['log', '--format=%an', `${tip}..${head}`]))
  return authors.some((a) => a !== 'B-aide') ? head : null
}

/**
 * Builds the approval on `tip` from the worktree as it is: the conversation commit, then the
 * approval. Returns the last commit, or `null` when there's nothing to land. A node-unit run
 * commits only the node files B-aide wrote for it in the root's shared worktree; a run on a
 * consolidated unit commits its own worktree's whole tree, squashed (decided 2026-12-09), which
 * must already hold `tip` unless `preview`.
 */
async function buildOn(draft: ApprovalDraft, worktree: string, tip: string, preview = false): Promise<{ last: string | null; approval: string | null }> {
  const { dir } = draft
  const conversation = conversationPath(dir, draft.unit, draft.pipe.id).rel
  const conversationText = contentOf(worktree, conversation)
  const title = (await loadTree(dir, draft.root)).tree.nodes.get(unitTop(draft.unit))?.title ?? draft.unit
  let parent = tip
  if (conversationText !== null) {
    const saved = await commitTree(dir, tip, [{ path: conversation, content: conversationText }], commitMessage(`Conversation: ${draft.pipe.name} on ${title}`, { agent: draft.agent }))
    if (saved) parent = saved
  }
  const message = commitMessage(draft.subject, { body: draft.summary, trailers: [...approvalTrailers(draft.pipe.id, draft.unit, draft.noNodes ? [] : draft.nodes), ...(draft.overrides ?? []).map((o) => `B-aide-Override: ${o.rule} (${o.reason.replace(/\s+/g, ' ').trim()})`), ...versionTrailer(dir, draft), ...(draft.trailers ?? [])], agent: draft.agent })
  const close = async () => (conversationText !== null ? await commitTree(dir, parent, [{ path: conversation, content: null }], commitMessage(`Close conversation: ${draft.pipe.name} on ${title}`, { agent: draft.agent })) : null)

  if (draft.unit.includes('@')) {
    const { tree, head } = await workTree(dir, draft.space ?? draft.unit)
    if (!preview && (await gitMaybe(dir, ['merge-base', '--is-ancestor', tip, head])) === null) throw new TipMovedError(draft.unit)
    const contentChanged = tree !== (await git(dir, ['rev-parse', `${tip}^{tree}`]))
    if (!contentChanged && draft.alreadyCurrent) return { last: await close(), approval: null }
    const extra = [draft.extraParent, await foreignHead(dir, draft, tip, head)].filter((p): p is string => Boolean(p))
    if (!preview && !(await revParse(dir, endeavorBranch(draft.root)))) {
      const touched = lines(await gitMaybe(dir, ['diff', '--name-only', tip, tree, '--', ...GUARDED]))
      if (touched.length) throw new Error(`${draft.pipe.name}'s work changes ${touched.map((f) => `\`${f}\``).join(', ')}. Rules, pipes and pipelines reach ${await completeBranch(dir)} only through the legislator and the plumber, so it wasn't landed.`)
    }
    const approval = await git(dir, ['commit-tree', tree, '-p', parent, ...extra.flatMap((p) => ['-p', p]), '-F', '-'], { input: message })
    return { last: approval, approval }
  }

  const files = runFiles(dir, draft.root, worktree, conversation)
  const changes: FileChange[] = files.map((f) => ({ path: f, content: contentOf(worktree, f) }))
  if (conversationText !== null) changes.push({ path: conversation, content: null })
  const contentChanged = (await commitTree(dir, tip, files.map((f) => ({ path: f, content: contentOf(worktree, f) })), 'probe')) !== null
  if (!contentChanged && draft.alreadyCurrent) {
    // Unchanged: no approval, so nothing goes stale. Only the conversation is kept and closed
    return { last: await close(), approval: null }
  }
  const approval = (await commitTree(dir, parent, changes, message)) ?? (await emptyCommit(dir, parent, message))
  return { last: approval, approval }
}

/**
 * Whether the run's work changes nothing on the endeavor tip: a consolidated unit's worktree
 * tree equals the tip's, or a node unit's files are as the tip has them. A redo that changes
 * nothing lands without your Accept (decided 2026-12-10).
 */
export async function changesNothing(draft: ApprovalDraft): Promise<boolean> {
  const tip = await revParse(draft.dir, await stateBranch(draft.dir, draft.root))
  if (!tip) return false
  if (draft.unit.includes('@')) return (await workTree(draft.dir, draft.space ?? draft.unit)).tree === (await git(draft.dir, ['rev-parse', `${tip}^{tree}`]))
  const worktree = endeavorWorktree(draft.dir, draft.root)
  if (!worktree) return false
  const files = runFiles(draft.dir, draft.root, worktree, conversationPath(draft.dir, draft.unit, draft.pipe.id).rel)
  return (await commitTree(draft.dir, tip, files.map((f) => ({ path: f, content: contentOf(worktree, f) })), 'probe')) === null
}

/**
 * The approval as it would land now, for the approval view while it waits for your Accept. Kept
 * under `refs/b-aide/offers/<pipe>/<unit>` so git doesn't collect it.
 */
export async function previewApproval(draft: ApprovalDraft): Promise<{ commit: string | null; base: string }> {
  const worktree = runWorktree(draft)
  if (!worktree) throw new Error(`${draft.root} has no worktree for ${draft.unit}.`)
  const branch = await stateBranch(draft.dir, draft.root)
  const tip = await revParse(draft.dir, branch)
  if (!tip) throw new Error(`${branch} doesn't exist.`)
  // A unit's own worktree shows its work against the tip it last took in
  const base = draft.unit.includes('@') ? await git(draft.dir, ['merge-base', tip, (await workTree(draft.dir, draft.space ?? draft.unit)).head]) : tip
  const { approval } = await buildOn(draft, worktree, base, true)
  if (approval) await git(draft.dir, ['update-ref', offerRef(draft.pipe.id, draft.unit), approval])
  return { commit: approval, base }
}

const offerRef = (pipe: string, unit: string) => `refs/b-aide/offers/${pipe}/${unit.replace('@', '/')}`

/**
 * Lands the approval on the endeavor branch by compare-and-swap, from the worktree as it is, then
 * brings the worktree's index up to the new tip (its files already match), removes the
 * conversation file, and clears what was pending.
 */
export async function landApproval(draft: ApprovalDraft): Promise<Landed> {
  const { dir, root } = draft
  const worktree = runWorktree(draft)
  if (!worktree) throw new Error(`${root} has no worktree for ${draft.unit}.`)
  // The branch the pipe works on: the endeavor branch, or complete after the merge (decided 2026-12-10)
  const branch = await stateBranch(dir, root)
  const onComplete = branch === (await completeBranch(dir)) && !(await revParse(dir, endeavorBranch(root)))
  const conversation = conversationPath(dir, draft.unit, draft.pipe.id).rel
  const files = runFiles(dir, root, worktree, conversation)
  for (let attempt = 0; ; attempt++) {
    const tip = await revParse(dir, branch)
    if (!tip) throw new Error(`${branch} doesn't exist.`)
    const { last, approval } = await buildOn(draft, worktree, tip)
    if (last) {
      // The compare-and-swap: refused if the branch moved since `tip` was read
      if (!(await swap(dir, branch, tip, last, onComplete, draft.pipe.id))) {
        if (attempt < 3) continue
        throw new Error(`${branch} kept moving while B-aide landed ${draft.pipe.name}'s approval. Accept again.`)
      }
      if (approval && draft.unit.includes('@')) await afterUnitLanding(dir, draft.space ?? draft.unit, approval, last)
      else await git(worktree, ['reset', '--quiet'])
    }
    rmSync(path.join(worktree, conversation), { force: true })
    notePending(dir, worktree, [...files, conversation], false)
    await gitMaybe(dir, ['update-ref', '-d', offerRef(draft.pipe.id, draft.unit)])
    updateState(dir, (s) => {
      delete s.pipeRuns[runKey(draft.pipe.id, draft.unit)]
    })
    await dropFinishedUnit(draft)
    landed(dir, root)
    return { commit: approval, tip: last ?? tip }
  }
}

/**
 * The compare-and-swap. `complete` is usually checked out in your folder, so it moves by
 * fast-forwarding that folder (`advance`); an endeavor branch moves by its ref alone, its
 * worktree's files already matching.
 */
async function swap(dir: string, branch: string, old: string, next: string, onComplete: boolean, pipe: string): Promise<boolean> {
  if (!onComplete) return (await gitMaybe(dir, ['update-ref', '-m', `b-aide: ${pipe} approval`, `refs/heads/${branch}`, next, old])) !== null
  try {
    await advance(dir, branch, old, next)
    return true
  } catch (error) {
    if (error instanceof AdvanceError && error.reason === 'moved') return false
    throw error
  }
}

/** A consolidated unit's worktree goes once no pipe after this one acts on that unit (the next isn't an artifact pipe). */
async function dropFinishedUnit(draft: ApprovalDraft) {
  if (!draft.unit.includes('@')) return
  // A redo's worktree of its own goes as soon as it lands: the thrower's stays
  if (draft.space && draft.space !== draft.unit) return removeUnitWorktree(draft.dir, draft.space)
  const { tree } = await loadTree(draft.dir, draft.root)
  const { snapshot } = await readSnapshot(draft.dir, draft.root, tree.nodes.get(draft.root)?.pipeline)
  const pipes = snapshot?.pipes ?? []
  const next = pipes[pipes.findIndex((p) => p.id === draft.pipe.id) + 1]
  if (next?.appliesTo !== 'artifact') await removeUnitWorktree(draft.dir, draft.unit)
}

/** The run record of a pipe on a unit. */
export const pipeRun = (dir: string, pipe: string, unit: string): PipeRunRecord | undefined => readState(dir).pipeRuns[runKey(pipe, unit)]
