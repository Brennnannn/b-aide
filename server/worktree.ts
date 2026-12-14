import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import path from 'node:path'
import { configDir, projectKey } from './config'
import { git, gitMaybe, lines } from './git'
import { inspectProject } from './project-inspect'
import { committedSetupCommand } from './setup-project'
import { readState, updateState, type WorktreeRecord } from './state'

/**
 * **Fork** (planning/language.md, Three git moves): a branch and a worktree off a tip, set up with
 * the setup command, the project's ignored env files and a port of its own. Worktrees live under
 * `~/.b-aide/wt/<project key>/<id>`, short for MAX_PATH.
 */

export const worktreePath = (dir: string, id: string) => path.join(configDir, 'wt', projectKey(dir), id)

/** Where git's `sh` is (every command runs under `sh -c`; on Windows, Git for Windows' own). */
let shPath: string | null = null
export async function findSh(): Promise<string> {
  if (shPath) return shPath
  if (process.platform !== 'win32') return (shPath = 'sh')
  const execPath = await git('.', ['--exec-path'])
  // <git>/mingw64/libexec/git-core → <git>
  const gitRoot = path.resolve(execPath, '..', '..', '..')
  for (const candidate of [path.join(gitRoot, 'bin', 'sh.exe'), path.join(gitRoot, 'usr', 'bin', 'sh.exe')]) {
    if (existsSync(candidate)) return (shPath = candidate)
  }
  return (shPath = 'sh')
}

const portFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })

/** The lowest port from 5200 that no other worktree of any project holds and nothing listens on. */
async function allocatePort(dir: string): Promise<number> {
  const taken = new Set(Object.values(readState(dir).worktrees).map((w) => w.port))
  for (let port = 5200; port < 6000; port++) if (!taken.has(port) && (await portFree(port))) return port
  throw new Error('No free port between 5200 and 5999 for a new worktree.')
}

/** The project folder's env files git ignores, copied into a worktree (planning/language.md, Git: worktrees). */
export async function copyEnvFiles(dir: string, worktree: string) {
  const ignored = lines(await gitMaybe(dir, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory']))
  for (const file of ignored) {
    if (file.endsWith('/') || !path.posix.basename(file).startsWith('.env') || file.includes('node_modules/')) continue
    const target = path.join(worktree, file)
    mkdirSync(path.dirname(target), { recursive: true })
    copyFileSync(path.join(dir, file), target)
  }
}

/** The setup command: the one committed on `complete`, or the lockfiles' suggestion. */
export async function setupCommandFor(dir: string, complete: string) {
  return (await committedSetupCommand(dir, complete)) || (await inspectProject(dir, complete)).suggestedSetupCommand
}

/** Runs a command under `sh -c` in `cwd`; resolves with its exit code and output (stdout and stderr together). */
export async function runCommand(command: string, cwd: string, env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; output: string }> {
  const sh = await findSh()
  return new Promise((resolve) => {
    const child = spawn(sh, ['-c', command], { cwd, env: { ...process.env, ...env }, windowsHide: true })
    let output = ''
    child.stdout.on('data', (chunk) => (output += String(chunk)))
    child.stderr.on('data', (chunk) => (output += String(chunk)))
    child.on('error', (error) => resolve({ code: null, output: output + String(error) }))
    child.on('close', (code) => resolve({ code, output }))
  })
}

/**
 * Forks `branch` off `start` into the worktree for `id`, or reuses it if it's already there.
 * `branch` `null` makes it detached at `start` (a pipe after the merge, working from `complete`).
 * The setup command runs in the background: nothing a Dialogue does waits for dependencies.
 */
export async function fork(dir: string, id: string, branch: string | null, start: string, complete: string, onSetupDone?: () => void): Promise<WorktreeRecord> {
  const existing = readState(dir).worktrees[id]
  if (existing && existsSync(existing.path)) return existing
  const target = worktreePath(dir, id)
  mkdirSync(path.dirname(target), { recursive: true })
  await git(dir, ['worktree', 'add', '--quiet', ...(branch ? ['-b', branch] : ['--detach']), target, start])
  await copyEnvFiles(dir, target)
  const command = await setupCommandFor(dir, complete)
  const record: WorktreeRecord = {
    path: target,
    branch: branch ?? '',
    port: await allocatePort(dir),
    setup: { status: command ? 'running' : 'none', command, at: new Date().toISOString() },
  }
  updateState(dir, (state) => void (state.worktrees[id] = record))
  if (command) {
    void runCommand(command, target, { PORT: String(record.port) }).then(({ code, output }) => {
      updateState(dir, (state) => {
        const w = state.worktrees[id]
        if (w) w.setup = { status: code === 0 ? 'done' : 'failed', command, output: output.slice(-8000), at: new Date().toISOString() }
      })
      onSetupDone?.()
    })
  }
  return record
}
