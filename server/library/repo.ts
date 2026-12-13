import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { LibraryStatus } from '../../shared/api-types'
import { configDir, normalizeDir } from '../config'
import { emit } from '../events'
import { git, gitMaybe, lines } from '../git'

/**
 * Your library (planning/pipeline-build.md, chunk 12, decided 2026-12-13): `~/.b-aide/` is a git
 * repo, branch `main`, tracking only what you keep to reuse (your rules, pipes and pipelines, and
 * your attachments); everything else there (runs, worktrees, state, drafts, usage, config) is
 * this machine's and ignored. It's read and written like a project, with no `b-aide/` prefix:
 * `rules/<name>/`, `pipes/<id>/`, `pipelines/<id>.md`. An optional remote of yours is pulled
 * (fast-forward only) when B-aide starts, and Sync in Settings pulls then pushes.
 */

export const libraryDir = configDir
export const LIBRARY_BRANCH = 'main'
const REMOTE = 'origin'

export const isLibrary = (dir: string) => normalizeDir(dir) === normalizeDir(libraryDir)

/** `b-aide/` in a project, nothing in your library: where the pipelines, pipes and rules folders are. */
export const homePrefix = (dir: string) => (isLibrary(dir) ? '' : 'b-aide/')

const GITIGNORE = `# B-aide: only your library is tracked here; the rest is this machine's.
/*
!/.gitignore
!/rules/
!/pipes/
!/pipelines/
!/attachments.json
`

/** Your git identity, or B-aide's when you have none, so the library can always commit. */
async function ensureIdentity() {
  if (!(await gitMaybe(libraryDir, ['config', 'user.name']))) await git(libraryDir, ['config', 'user.name', 'B-aide'])
  if (!(await gitMaybe(libraryDir, ['config', 'user.email']))) await git(libraryDir, ['config', 'user.email', 'b-aide@users.noreply.github.com'])
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Runs `work` alone among the library's writes: two requests at once would otherwise race for
 * its index (`index.lock`), and the loser's commit would be lost.
 */
export function withLibraryLock<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work)
  queue = run.catch(() => undefined)
  return run
}

/** Commits whatever changed in the tracked files, if anything did. Returns the commit, or `null`. */
export async function commitLibraryChanges(subject: string, body?: string): Promise<string | null> {
  await ready()
  return withLibraryLock(() => commitNow(subject, body))
}

async function commitNow(subject: string, body?: string): Promise<string | null> {
  await git(libraryDir, ['add', '-A'])
  if ((await gitMaybe(libraryDir, ['diff', '--cached', '--quiet'])) !== null) return null
  await git(libraryDir, ['commit', '-q', '-F', '-'], { input: [subject, body?.trim()].filter(Boolean).join('\n\n') + '\n' })
  libraryChanged()
  return git(libraryDir, ['rev-parse', 'HEAD'])
}

/** Makes `~/.b-aide/` a repo the first time, and takes in any change made to it by hand since. */
async function init() {
  const fresh = !existsSync(path.join(libraryDir, '.git'))
  if (fresh) {
    await git(path.dirname(libraryDir), ['init', '-q', '-b', LIBRARY_BRANCH, libraryDir])
    // Files exactly as committed: the library is read both from its tip and from these files
    await git(libraryDir, ['config', 'core.autocrlf', 'false'])
  }
  if (!existsSync(path.join(libraryDir, '.gitignore'))) writeFileSync(path.join(libraryDir, '.gitignore'), GITIGNORE)
  await ensureIdentity()
  await git(libraryDir, ['add', '-A'])
  if ((await gitMaybe(libraryDir, ['diff', '--cached', '--quiet'])) === null) {
    await git(libraryDir, ['commit', '-q', '-m', fresh ? 'Library: start' : 'Library: take in changes made outside B-aide'])
  }
}

let readyPromise: Promise<void> | null = null

/** The library repo, made once per launch, then a pull from your remote if you have one. */
export function ready(): Promise<void> {
  readyPromise ??= withLibraryLock(init).then(() => {
    void pull().catch((error: unknown) => console.error('Pulling your library', error))
  })
  return readyPromise
}

// ---- The remote ----

let last: LibraryStatus['last'] = null

export async function remoteUrl(): Promise<string | null> {
  return (await gitMaybe(libraryDir, ['remote', 'get-url', REMOTE]))?.trim() || null
}

/** Ahead and behind the remote's `main`, from the last fetch; `null` when the remote has no `main` yet. */
async function counts(): Promise<{ ahead: number; behind: number } | null> {
  const out = await gitMaybe(libraryDir, ['rev-list', '--left-right', '--count', `${LIBRARY_BRANCH}...${REMOTE}/${LIBRARY_BRANCH}`])
  if (!out) return null
  const [ahead, behind] = out.trim().split(/\s+/).map(Number)
  return { ahead: ahead ?? 0, behind: behind ?? 0 }
}

/** Tells every page showing the library (its Pipes and Pipelines pages, Settings) to refetch. */
export function libraryChanged() {
  emit({ type: 'library' })
  emit({ type: 'project', project: libraryDir })
  emit({ type: 'pipes', project: libraryDir })
}

const note = (ok: boolean, message: string) => {
  last = { at: new Date().toISOString(), ok, message }
  emit({ type: 'library' })
}

/** Takes in the remote's commits when yours have nothing it lacks; says so, and merges nothing, when both moved. */
async function fastForward(): Promise<{ ok: boolean; message: string; ahead: number }> {
  const c = await counts()
  if (!c) return { ok: true, message: 'The remote has no library yet.', ahead: Number((await gitMaybe(libraryDir, ['rev-list', '--count', LIBRARY_BRANCH]))?.trim() || 0) }
  if (c.behind && c.ahead) return { ok: false, message: `Your library and the remote have both changed (${c.ahead} here, ${c.behind} there), so nothing was merged. Sort it out in ${libraryDir} with git, then Sync again.`, ahead: c.ahead }
  if (c.behind) {
    try {
      await git(libraryDir, ['merge', '--ff-only', '--quiet', `${REMOTE}/${LIBRARY_BRANCH}`])
    } catch (error) {
      return { ok: false, message: `Couldn't take in the remote's changes: ${error instanceof Error ? error.message : String(error)}`, ahead: c.ahead }
    }
    libraryChanged()
    return { ok: true, message: `Took in ${c.behind} commit${c.behind === 1 ? '' : 's'} from the remote.`, ahead: 0 }
  }
  return { ok: true, message: 'Up to date with the remote.', ahead: c.ahead }
}

/** At start: fetch and fast-forward, when there's a remote. */
export async function pull() {
  if (!(await remoteUrl())) return
  try {
    await git(libraryDir, ['fetch', '--quiet', REMOTE])
  } catch (error) {
    return note(false, `Couldn't reach your remote: ${error instanceof Error ? error.message : String(error)}`)
  }
  const result = await withLibraryLock(fastForward)
  note(result.ok, result.message)
}

/** Sync: fetch, fast-forward, then push what the remote lacks. */
export async function sync(): Promise<LibraryStatus> {
  await ready()
  if (!(await remoteUrl())) throw Object.assign(new Error('Set a remote first.'), { status: 409 })
  try {
    await git(libraryDir, ['fetch', '--quiet', REMOTE])
  } catch (error) {
    note(false, `Couldn't reach your remote: ${error instanceof Error ? error.message : String(error)}`)
    return libraryStatus()
  }
  const result = await withLibraryLock(fastForward)
  if (!result.ok) {
    note(false, result.message)
    return libraryStatus()
  }
  if (result.ahead) {
    try {
      await git(libraryDir, ['push', '--quiet', '-u', REMOTE, LIBRARY_BRANCH])
      note(true, `Pushed ${result.ahead} commit${result.ahead === 1 ? '' : 's'} to the remote.`)
    } catch (error) {
      note(false, `Couldn't push: ${error instanceof Error ? error.message : String(error)}`)
    }
  } else note(true, result.message)
  return libraryStatus()
}

export async function setRemote(url: string): Promise<LibraryStatus> {
  await ready()
  const now = await remoteUrl()
  const next = url.trim()
  if (!next) {
    if (now) await git(libraryDir, ['remote', 'remove', REMOTE])
  } else if (now) await git(libraryDir, ['remote', 'set-url', REMOTE, next])
  else await git(libraryDir, ['remote', 'add', REMOTE, next])
  last = null
  emit({ type: 'library' })
  return libraryStatus()
}

export async function libraryStatus(): Promise<LibraryStatus> {
  await ready()
  const remote = await remoteUrl()
  const c = remote ? await counts() : null
  const head = lines(await gitMaybe(libraryDir, ['log', '-1', '--format=%h %s']))[0] ?? null
  return { dir: libraryDir, remote, ahead: c?.ahead ?? null, behind: c?.behind ?? null, head, last }
}

/** The library's commit that last changed `file` (a path in it), short: a copy's `copiedFrom.version`. */
export async function libraryVersion(file: string): Promise<string | null> {
  await ready()
  return (await gitMaybe(libraryDir, ['log', '-1', '--format=%H', LIBRARY_BRANCH, '--', file]))?.trim().slice(0, 7) || null
}

/** Whether two short-or-long hashes name the same commit. */
export const sameVersion = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && (a.startsWith(b) || b.startsWith(a)))
