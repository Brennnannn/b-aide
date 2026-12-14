import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/**
 * B-aide's git (planning/language.md, Git and Three git moves). Everything here shells out to
 * the git on PATH; nothing checks out `complete` or moves a branch except through `advance`,
 * which is a compare-and-swap.
 */

export class GitError extends Error {
  constructor(
    readonly args: string[],
    readonly stderr: string,
    readonly code: number | null,
  ) {
    super(`git ${args.join(' ')} failed: ${stderr.trim() || `exit ${code}`}`)
  }
}

type GitOptions = { env?: NodeJS.ProcessEnv; input?: string }

/** Runs git in `dir` and returns its stdout, trimmed of the final newline. Throws `GitError`. */
export function git(dir: string, args: string[], options: GitOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['-C', dir, ...args],
      { maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...options.env } },
      (error, stdout, stderr) => {
        if (error) reject(new GitError(args, String(stderr), typeof error.code === 'number' ? error.code : null))
        else resolve(String(stdout).replace(/\r?\n$/, ''))
      },
    )
    if (options.input !== undefined) child.stdin?.end(options.input)
  })
}

/** `git` that returns `null` instead of throwing (a missing ref, not a repo). */
export async function gitMaybe(dir: string, args: string[], options?: GitOptions): Promise<string | null> {
  try {
    return await git(dir, args, options)
  } catch (error) {
    if (error instanceof GitError) return null
    throw error
  }
}

export const lines = (text: string | null) => (text ? text.split(/\r?\n/).filter(Boolean) : [])

export const revParse = (dir: string, rev: string) => gitMaybe(dir, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])

/** The trailer every commit B-aide makes ends with (planning/language.md, Authorship). */
export const B_AIDE_COAUTHOR = 'Co-Authored-By: B-aide <b-aide@users.noreply.github.com>'

/**
 * A commit message: subject, optional body, then trailers in one block. `agent` names the
 * agent whose work is in it ("Claude Opus 5.5"), which goes before B-aide's own co-author line.
 */
export function commitMessage(subject: string, { body, trailers = [], agent }: { body?: string; trailers?: string[]; agent?: string } = {}) {
  const all = [...trailers, ...(agent ? [`Co-Authored-By: ${agent} <noreply@anthropic.com>`] : []), B_AIDE_COAUTHOR]
  return [subject, body?.trim(), all.join('\n')].filter(Boolean).join('\n\n') + '\n'
}

/** The worktree each local branch is checked out in, from `git worktree list --porcelain`. */
export async function checkedOutBranches(dir: string): Promise<Map<string, string>> {
  const out = await git(dir, ['worktree', 'list', '--porcelain'])
  const map = new Map<string, string>()
  let worktree = ''
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) worktree = line.slice('worktree '.length)
    else if (line.startsWith('branch refs/heads/')) map.set(line.slice('branch refs/heads/'.length), worktree)
  }
  return map
}

/** One file to write in a Record without a worktree; `content: null` deletes it. */
export type FileChange = { path: string; content: string | null }

/**
 * **Record** without a worktree: a commit on top of `parent` with `changes` applied to its tree,
 * made with git's plumbing in a throwaway index, so nothing is checked out and no folder is
 * touched. Authored by you (the repo's git identity). Returns the new commit, or `null` when the
 * changes leave the tree as it was.
 */
export async function commitTree(dir: string, parent: string, changes: FileChange[], message: string, extraParents: string[] = []): Promise<string | null> {
  const temp = mkdtempSync(path.join(tmpdir(), 'b-aide-index-'))
  const env = { GIT_INDEX_FILE: path.join(temp, 'index') }
  try {
    await git(dir, ['read-tree', parent], { env })
    for (const change of changes) {
      if (change.content === null) {
        await git(dir, ['update-index', '--force-remove', '--', change.path], { env })
        continue
      }
      const blob = await git(dir, ['hash-object', '-w', '--stdin'], { input: change.content })
      await git(dir, ['update-index', '--add', '--cacheinfo', `100644,${blob},${change.path}`], { env })
    }
    const tree = await git(dir, ['write-tree'], { env })
    const parentTree = await git(dir, ['rev-parse', `${parent}^{tree}`])
    if (tree === parentTree && extraParents.length === 0) return null
    const parents = [parent, ...extraParents].flatMap((p) => ['-p', p])
    return await git(dir, ['commit-tree', tree, ...parents, '-F', '-'], { input: message })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/** Why an advance didn't happen: the branch had moved, or its worktree couldn't take the change. */
export class AdvanceError extends Error {
  constructor(
    message: string,
    readonly reason: 'moved' | 'worktree',
  ) {
    super(message)
  }
}

/**
 * **Advance**, a compare-and-swap (planning/language.md, Every advance is a compare-and-swap):
 * moves `branch` from `old` to `next` only if it still points at `old`. When the branch is
 * checked out in a worktree (`complete` in your folder, an endeavor branch in its worktree), it
 * fast-forwards that worktree instead of moving the ref under its files; uncommitted files there
 * stay unless the move changes them, and then it fails.
 */
export async function advance(dir: string, branch: string, old: string, next: string) {
  const worktree = (await checkedOutBranches(dir)).get(branch)
  if (!worktree) {
    try {
      await git(dir, ['update-ref', '-m', 'b-aide: advance', `refs/heads/${branch}`, next, old])
    } catch (error) {
      if (error instanceof GitError) throw new AdvanceError(`${branch} moved while B-aide was working on it.`, 'moved')
      throw error
    }
    return
  }
  const head = await git(worktree, ['rev-parse', 'HEAD'])
  if (head !== old) throw new AdvanceError(`${branch} moved while B-aide was working on it.`, 'moved')
  try {
    await git(worktree, ['merge', '--ff-only', '--quiet', next])
  } catch (error) {
    if (error instanceof GitError) throw new AdvanceError(`Couldn't update ${worktree}: ${error.stderr.trim()}`, 'worktree')
    throw error
  }
}

/**
 * **Record** without a worktree, then **advance** `branch` to it: the way code commits B-aide's
 * own files to `complete` (`Instantiate B-aide`, an edited setup command). Retries once if the
 * branch moved in between. Returns the new commit, or `null` if there was nothing to change.
 */
export async function commitToBranch(dir: string, branch: string, changes: (tip: string) => Promise<FileChange[]> | FileChange[], message: string) {
  for (let attempt = 0; ; attempt++) {
    const tip = await revParse(dir, branch)
    if (!tip) throw new Error(`Branch ${branch} not found.`)
    const commit = await commitTree(dir, tip, await changes(tip), message)
    if (!commit) return null
    try {
      await advance(dir, branch, tip, commit)
      return commit
    } catch (error) {
      if (error instanceof AdvanceError && error.reason === 'moved' && attempt === 0) continue
      throw error
    }
  }
}

/** A file's content at a commit, or `null` if it isn't there. */
export const showFile = (dir: string, rev: string, file: string) => gitMaybe(dir, ['show', `${rev}:${file}`])

/** Whether a path (file or folder) exists in a commit's tree. */
export async function pathExists(dir: string, rev: string, file: string) {
  return (await gitMaybe(dir, ['cat-file', '-e', `${rev}:${file}`])) !== null
}
