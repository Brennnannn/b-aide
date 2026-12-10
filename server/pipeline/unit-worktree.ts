import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'
import { git, gitMaybe, lines, revParse } from '../git'
import { readState, updateState } from '../state'
import { rootOf } from '../endeavors/format'
import { completeBranch, endeavorBranch, endeavorWorktree, unitWorktree } from '../endeavors/store'
import { stateBranch } from '../endeavors/states'
import { fork } from '../worktree'

/**
 * A consolidated unit's own worktree (planning/pipeline-build.md, chunk 6, decided 2026-12-09).
 * The first run on a `<top>@<pipe>` unit forks it, on a short-lived branch `b-aide/<unit>`, from
 * the endeavor branch's tip; every later pipe on that unit works there in turn. Its work reaches
 * the endeavor branch only as approvals: B-aide commits the worktree, merges the endeavor tip in
 * (a conflict stops there, for the agent to settle), and the approval's tree is the worktree's,
 * squashed onto the tip by compare-and-swap (`approvals.ts`). Nodes aren't branches: this branch
 * exists only to keep a plan's code apart from other runs while it's written.
 */

export const unitBranch = (unit: string) => `b-aide/${unit}`

/** The unit's worktree, forked from the endeavor tip if it isn't there yet. */
export async function ensureUnitWorktree(dir: string, unit: string): Promise<string> {
  const existing = unitWorktree(dir, unit)
  if (existing) return existing
  const root = rootOf(unit)
  const complete = await completeBranch(dir)
  // After the merge there's no endeavor branch: a pipe works detached at complete's tip (decided 2026-12-10)
  const signedOff = !(await revParse(dir, endeavorBranch(root)))
  const tip = await revParse(dir, signedOff ? complete : endeavorBranch(root))
  if (!tip) throw new Error(`${signedOff ? complete : endeavorBranch(root)} doesn't exist.`)
  // A branch left behind by a worktree that's gone: start again from the tip
  updateState(dir, (s) => void delete s.worktrees[unit])
  await gitMaybe(dir, ['worktree', 'prune'])
  if (await revParse(dir, unitBranch(unit))) await git(dir, ['branch', '-D', unitBranch(unit)])
  const record = await fork(dir, unit, signedOff ? null : unitBranch(unit), tip, complete)
  return record.path
}

/** Commits everything the worktree changes (ignored files stay out), so its tree is the work. Concludes a merge you settled. */
async function commitWork(worktree: string, message: string) {
  await git(worktree, ['add', '--all'])
  const merging = existsSync(path.join(await gitDirOf(worktree), 'MERGE_HEAD'))
  if (!merging && (await gitMaybe(worktree, ['diff', '--cached', '--quiet'])) !== null) return
  await git(worktree, ['-c', 'user.name=B-aide', '-c', 'user.email=noreply@b-aide.local', 'commit', '--quiet', '--no-verify', '-m', message])
}

const gitDirOf = async (worktree: string) => path.resolve(worktree, await git(worktree, ['rev-parse', '--git-dir']))

/** Files still holding conflict markers, from a merge the agent was asked to settle. */
async function markersLeft(worktree: string): Promise<string[]> {
  const out = await gitMaybe(worktree, ['grep', '-l', '-E', '^(<<<<<<<|>>>>>>>) ', '--', '.'])
  return lines(out)
}

export type Integrated = { kind: 'clean'; moved: boolean } | { kind: 'conflict'; files: string[]; text: string }

/**
 * Brings the endeavor tip into the unit's worktree: its work committed, then the tip merged in.
 * `moved` is whether the merge brought anything new. On a conflict the markers stay in the
 * worktree and `text` says what to do, for the agent (not counted toward escalation).
 */
export async function integrate(dir: string, unit: string): Promise<Integrated> {
  const worktree = unitWorktree(dir, unit)
  if (!worktree) throw new Error(`${unit} has no worktree.`)
  const left = await markersLeft(worktree)
  if (left.length) {
    return { kind: 'conflict', files: left, text: `Nothing was offered: ${left.map((f) => `\`${f}\``).join(', ')} still ${left.length === 1 ? 'holds' : 'hold'} conflict markers from merging the endeavor branch in. Settle them, then offer your approval again.` }
  }
  await commitWork(worktree, `Work on ${unit}`)
  // The branch its pipe works on: the endeavor branch, or complete after the merge
  const branch = await stateBranch(dir, rootOf(unit))
  const tip = await revParse(dir, branch)
  if (!tip) throw new Error(`${branch} doesn't exist.`)
  if ((await gitMaybe(worktree, ['merge-base', '--is-ancestor', tip, 'HEAD'])) !== null) return { kind: 'clean', moved: false }
  const merged = await gitMaybe(worktree, ['-c', 'user.name=B-aide', '-c', 'user.email=noreply@b-aide.local', 'merge', '--no-edit', '--no-verify', '-m', `Merge ${branch} into ${unit}`, tip])
  if (merged !== null) return { kind: 'clean', moved: true }
  const files = lines(await gitMaybe(worktree, ['diff', '--name-only', '--diff-filter=U']))
  const by = lines(await gitMaybe(worktree, ['log', '--format=%h %s', `HEAD..${tip}`, '--', ...files])).slice(0, 10)
  return {
    kind: 'conflict',
    files,
    text: [
      `Nothing was offered: ${branch} moved while you worked, and merging it into your worktree conflicts in ${files.map((f) => `\`${f}\``).join(', ')}.`,
      by.length ? `Approvals that changed them since you started:\n${by.map((b) => `- ${b}`).join('\n')}` : '',
      'The conflict markers are in those files now. Settle each one (keep both sides’ intent), then offer your approval again; B-aide concludes the merge then.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}

/** The worktree's committed tree, for the approval, and the commit it's on. */
export async function workTree(dir: string, unit: string): Promise<{ tree: string; head: string }> {
  const worktree = unitWorktree(dir, unit)
  if (!worktree) throw new Error(`${unit} has no worktree.`)
  await commitWork(worktree, `Work on ${unit}`)
  const head = await git(worktree, ['rev-parse', 'HEAD'])
  return { head, tree: await git(worktree, ['rev-parse', 'HEAD^{tree}']) }
}

/**
 * After an approval landed from the unit's worktree: the worktree moves to the new tip (its tree
 * is the approval's, so nothing is lost), and the root's own worktree takes the files the
 * approval changed, so it matches its branch again without touching other runs' files.
 */
export async function afterUnitLanding(dir: string, unit: string, approval: string, landedTip: string) {
  const worktree = unitWorktree(dir, unit)
  if (worktree) await git(worktree, ['reset', '--quiet', '--hard', landedTip])
  const rootTree = endeavorWorktree(dir, rootOf(unit))
  if (!rootTree) return
  const changed = lines(await gitMaybe(dir, ['diff', '--name-status', '--no-renames', `${approval}^`, approval]))
  await git(rootTree, ['reset', '--quiet'])
  for (const line of changed) {
    const [status, file] = line.split('\t')
    if (!file || file.endsWith('.dialogue.md')) continue
    if (status === 'D') rmSync(path.join(rootTree, file), { force: true })
    else await git(rootTree, ['checkout', landedTip, '--', file])
  }
}

/** Removes the unit's worktree and branch, once no pipe after the last approval works on that unit. */
export async function removeUnitWorktree(dir: string, unit: string) {
  const record = readState(dir).worktrees[unit]
  if (record && existsSync(record.path)) await gitMaybe(dir, ['worktree', 'remove', '--force', record.path])
  await gitMaybe(dir, ['worktree', 'prune'])
  await gitMaybe(dir, ['branch', '-D', unitBranch(unit)])
  updateState(dir, (s) => void delete s.worktrees[unit])
}
