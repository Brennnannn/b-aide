import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { ProjectCheck, ProjectInspection } from '../shared/api-types'
import { committedSetupCommand } from './setup-project'

const exec = promisify(execFile)

/** Runs git in `dir`; `null` if it fails (not a repo, no such ref, ...). */
async function git(dir: string, ...args: string[]): Promise<string | null> {
  try {
    const { stdout } = await exec('git', ['-C', dir, ...args], { maxBuffer: 16 * 1024 * 1024, windowsHide: true })
    return stdout.trim()
  } catch {
    return null
  }
}

const lines = (text: string | null) => (text ? text.split(/\r?\n/).filter(Boolean) : [])

/** Git 2.38 is the oldest with `merge-tree --write-tree`, which sign-off relies on. */
const MIN_GIT: [number, number] = [2, 38]

async function gitVersion(): Promise<{ text: string; ok: boolean } | null> {
  const out = await git('.', '--version')
  const match = out?.match(/(\d+)\.(\d+)/)
  if (!out || !match) return null
  const [major, minor] = [Number(match[1]), Number(match[2])]
  return { text: out.replace(/^git version /, ''), ok: major > MIN_GIT[0] || (major === MIN_GIT[0] && minor >= MIN_GIT[1]) }
}

/**
 * The setup command each lockfile suggests (planning/language.md, the setup command table).
 * Several lockfiles (a monorepo) join theirs with `&&`, each run in its own folder.
 */
function suggestFor(dir: string, lockfile: string): string | null {
  const name = path.posix.basename(lockfile)
  const folder = path.posix.dirname(lockfile)
  const command = (() => {
    switch (name) {
      case 'pnpm-lock.yaml':
        return 'pnpm install --frozen-lockfile'
      case 'package-lock.json':
        return 'npm ci'
      case 'yarn.lock': {
        // Yarn 1.x (from `packageManager`) still uses --frozen-lockfile
        try {
          const pkg = JSON.parse(readFileSync(path.join(dir, folder, 'package.json'), 'utf8')) as { packageManager?: string }
          if (pkg.packageManager?.startsWith('yarn@1')) return 'yarn install --frozen-lockfile'
        } catch {}
        return 'yarn install --immutable'
      }
      case 'bun.lock':
      case 'bun.lockb':
        return 'bun install --frozen-lockfile'
      case 'uv.lock':
        return 'uv sync --frozen'
      case 'poetry.lock':
        return 'poetry install --no-root'
      case 'Gemfile.lock':
        return 'bundle install'
      case 'Cargo.lock':
        return 'cargo fetch'
      case 'go.sum':
        return 'go mod download'
      default:
        return null
    }
  })()
  if (!command) return null
  return folder === '.' ? command : `cd ${folder} && ${command}`
}

const LOCKFILES = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb', 'uv.lock', 'poetry.lock', 'Gemfile.lock', 'Cargo.lock', 'go.sum']

/**
 * Reads what setting up `dir` needs: its branches, lockfiles and suggested setup command, the
 * env files git ignores, the three checks, and whether it's set up already. Runs only read-only
 * git commands. `complete` is the branch to look for `b-aide/` on; it defaults to the current one.
 */
export async function inspectProject(dir: string, complete?: string): Promise<ProjectInspection> {
  const [inRepo, head, version] = await Promise.all([git(dir, 'rev-parse', '--is-inside-work-tree'), git(dir, 'rev-parse', '--verify', '--quiet', 'HEAD'), gitVersion()])
  const isRepo = inRepo === 'true'
  const hasCommit = isRepo && Boolean(head)

  const [branchList, current, tracked, ignored] = isRepo
    ? await Promise.all([
        git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'),
        git(dir, 'branch', '--show-current'),
        git(dir, 'ls-files'),
        // --directory lists an ignored folder (node_modules/) as one entry rather than walking it
        git(dir, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory'),
      ])
    : [null, null, null, null]

  const branches = lines(branchList)
  const lockfiles = lines(tracked).filter((file) => LOCKFILES.includes(path.posix.basename(file)) && !file.includes('node_modules/'))
  const envFiles = lines(ignored).filter((file) => !file.endsWith('/') && path.posix.basename(file).startsWith('.env'))
  const bAideBranches = branches.filter((branch) => branch.startsWith('b-aide/'))
  const completeBranch = complete || current || null
  const setUp = Boolean(hasCommit && completeBranch && (await git(dir, 'cat-file', '-e', `${completeBranch}:b-aide/README.md`)) !== null)

  const checks: ProjectCheck[] = [
    {
      id: 'repo',
      // Any folder (planning/language.md): one that isn't a repository gets git init at Set up
      label: !isRepo ? 'Not a git repository yet: Set up starts one on main' : hasCommit ? 'Git repository with commits' : 'Git repository has no commits yet',
      ok: !isRepo || hasCommit,
      fix: 'Commit your existing files first. Committing work already in a repository is your call.',
    },
    {
      id: 'git-version',
      label: version ? `Git ${version.text}` : 'Git not found',
      ok: Boolean(version?.ok),
      fix: version ? `B-aide needs git ${MIN_GIT.join('.')} or later. Update git, then check again.` : 'Install git, then check again.',
    },
    {
      id: 'no-b-aide-branches',
      label: bAideBranches.length && !setUp ? `${bAideBranches.length} branch${bAideBranches.length === 1 ? '' : 'es'} named b-aide/* already exist` : 'No b-aide/* branches',
      // Once set up, b-aide/* branches are B-aide's own
      ok: setUp || bAideBranches.length === 0,
      fix: `Rename or delete ${bAideBranches.slice(0, 3).join(', ')}${bAideBranches.length > 3 ? ', ...' : ''}. B-aide names its own branches that way.`,
    },
  ]

  return {
    dir,
    willInit: !isRepo,
    committedSetupCommand: setUp && completeBranch ? await committedSetupCommand(dir, completeBranch) : '',
    branches: isRepo ? branches : ['main'],
    currentBranch: isRepo ? current || null : 'main',
    lockfiles,
    suggestedSetupCommand: lockfiles
      .map((file) => suggestFor(dir, file))
      .filter(Boolean)
      .join(' && '),
    envFiles,
    checks,
    setUp,
  }
}
