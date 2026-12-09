import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { unitTop } from '../../shared/node-state'
import { commitMessage, commitTree, git, gitMaybe, revParse, type FileChange } from '../git'
import { readState, runKey, updateState, type PipeRunRecord } from '../state'
import { approvalTrailers } from '../endeavors/states'
import { conversationPath, endeavorBranch, endeavorWorktree, ENDEAVORS_DIR, loadTree, notePending } from '../endeavors/store'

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
  /** Your overrides of its mechanical rules, recorded as `B-aide-Override: <rule> (<reason>)` (rules.md, When review fails). */
  overrides?: { rule: string; reason: string }[]
}

/** Landed: the approval commit, or `null` when the artifact was unchanged and made none. */
export type Landed = { commit: string | null; tip: string }

const landedHooks: ((dir: string, root: string) => void | Promise<void>)[] = []
/** Called after every landing, so pipes whose wait is now met can start (the runner registers it). */
export const onLanded = (hook: (dir: string, root: string) => void | Promise<void>) => landedHooks.push(hook)

/**
 * The files a run in the endeavor worktree commits: what B-aide wrote there under the root's
 * folder and hasn't committed, without other runs' conversations or a plan draft.
 */
function runFiles(dir: string, root: string, worktree: string, conversation: string): string[] {
  const folder = `${ENDEAVORS_DIR}/${root}/`
  return (readState(dir).pending[worktree] ?? []).filter((f) => f.startsWith(folder) && f !== conversation && !f.endsWith('.dialogue.md') && !f.endsWith('.build.md'))
}

const contentOf = (worktree: string, rel: string): string | null => {
  const file = path.join(worktree, rel)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

/** A commit whose tree is its parent's: an approval of an artifact that's already on the branch. */
const emptyCommit = async (dir: string, parent: string, message: string) => git(dir, ['commit-tree', `${parent}^{tree}`, '-p', parent, '-F', '-'], { input: message })

/**
 * Builds the approval on `tip` from the worktree as it is: the conversation commit, then the
 * approval. Returns the last commit, or `null` when there's nothing to land.
 */
async function buildOn(draft: ApprovalDraft, worktree: string, tip: string): Promise<{ last: string | null; approval: string | null }> {
  const { dir } = draft
  const conversation = conversationPath(dir, draft.unit, draft.pipe.id).rel
  const conversationText = contentOf(worktree, conversation)
  const title = (await loadTree(dir, draft.root)).tree.nodes.get(unitTop(draft.unit))?.title ?? draft.unit
  let parent = tip
  if (conversationText !== null) {
    const saved = await commitTree(dir, tip, [{ path: conversation, content: conversationText }], commitMessage(`Conversation: ${draft.pipe.name} on ${title}`, { agent: draft.agent }))
    if (saved) parent = saved
  }
  const files = runFiles(dir, draft.root, worktree, conversation)
  const changes: FileChange[] = files.map((f) => ({ path: f, content: contentOf(worktree, f) }))
  if (conversationText !== null) changes.push({ path: conversation, content: null })
  const contentChanged = (await commitTree(dir, tip, files.map((f) => ({ path: f, content: contentOf(worktree, f) })), 'probe')) !== null
  if (!contentChanged && draft.alreadyCurrent) {
    // Unchanged: no approval, so nothing goes stale. Only the conversation is kept and closed
    const closed = conversationText !== null ? await commitTree(dir, parent, changes, commitMessage(`Close conversation: ${draft.pipe.name} on ${title}`, { agent: draft.agent })) : null
    return { last: closed, approval: null }
  }
  const message = commitMessage(draft.subject, { body: draft.summary, trailers: [...approvalTrailers(draft.pipe.id, draft.unit, draft.nodes), ...(draft.overrides ?? []).map((o) => `B-aide-Override: ${o.rule} (${o.reason.replace(/\s+/g, ' ').trim()})`)], agent: draft.agent })
  const approval = (await commitTree(dir, parent, changes, message)) ?? (await emptyCommit(dir, parent, message))
  return { last: approval, approval }
}

/**
 * The approval as it would land now, for the approval view while it waits for your Accept. Kept
 * under `refs/b-aide/offers/<pipe>/<unit>` so git doesn't collect it.
 */
export async function previewApproval(draft: ApprovalDraft): Promise<{ commit: string | null; base: string }> {
  const worktree = endeavorWorktree(draft.dir, draft.root)
  if (!worktree) throw new Error(`${draft.root} has no endeavor worktree.`)
  const base = await revParse(draft.dir, endeavorBranch(draft.root))
  if (!base) throw new Error(`${endeavorBranch(draft.root)} doesn't exist.`)
  const { approval } = await buildOn(draft, worktree, base)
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
  const worktree = endeavorWorktree(dir, root)
  if (!worktree) throw new Error(`${root} has no endeavor worktree.`)
  const branch = endeavorBranch(root)
  const conversation = conversationPath(dir, draft.unit, draft.pipe.id).rel
  const files = runFiles(dir, root, worktree, conversation)
  for (let attempt = 0; ; attempt++) {
    const tip = await revParse(dir, branch)
    if (!tip) throw new Error(`${branch} doesn't exist.`)
    const { last, approval } = await buildOn(draft, worktree, tip)
    if (last) {
      // The compare-and-swap: refused if the branch moved since `tip` was read
      if ((await gitMaybe(dir, ['update-ref', '-m', `b-aide: ${draft.pipe.id} approval`, `refs/heads/${branch}`, last, tip])) === null) {
        if (attempt < 3) continue
        throw new Error(`${branch} kept moving while B-aide landed ${draft.pipe.name}'s approval. Accept again.`)
      }
      await git(worktree, ['reset', '--quiet'])
    }
    rmSync(path.join(worktree, conversation), { force: true })
    notePending(dir, worktree, [...files, conversation], false)
    await gitMaybe(dir, ['update-ref', '-d', offerRef(draft.pipe.id, draft.unit)])
    updateState(dir, (s) => {
      delete s.pipeRuns[runKey(draft.pipe.id, draft.unit)]
    })
    for (const hook of landedHooks) void Promise.resolve(hook(dir, root)).catch((error: unknown) => console.error('After a landing', error))
    return { commit: approval, tip: last ?? tip }
  }
}

/** The run record of a pipe on a unit. */
export const pipeRun = (dir: string, pipe: string, unit: string): PipeRunRecord | undefined => readState(dir).pipeRuns[runKey(pipe, unit)]
