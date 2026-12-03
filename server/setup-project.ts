import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { commitMessage, commitToBranch, git, gitMaybe, pathExists, revParse, showFile, type FileChange } from './git'

/**
 * Setting up a repo (planning/language.md, Setting up a repo): the `Instantiate B-aide` commit
 * on `complete`, made without a checkout, writing only what isn't there yet; and the one project
 * setting in the repo, an edited setup command in `b-aide/settings.json`.
 */

const README = `# b-aide

This folder belongs to B-aide. It holds the project's endeavors (designs, as markdown) and its
rules (how B-aide's agents design, plan, build, review and publish here).

Change it through B-aide rather than by hand: B-aide checks what it writes, and its files refer to
one another by ID.
`

/** The default publish rule: push to the remote branch `complete` tracks, or no steps without one. */
async function featureRule(dir: string, complete: string) {
  const upstream = await gitMaybe(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${complete}@{upstream}`])
  const slash = upstream?.indexOf('/') ?? -1
  const steps =
    upstream && slash > 0
      ? `steps:\n  - run: git push ${upstream.slice(0, slash)} HEAD:${upstream.slice(slash + 1)}\n`
      : 'steps: []\n'
  const description = upstream ? `A new feature: sign off, then push to ${upstream}.` : 'A new feature: sign off. No remote yet, so nothing is pushed.'
  return `---\nname: feature\ndescription: ${description}\n${steps}---\n\nSigned off into ${complete}${upstream ? ` and pushed to ${upstream}` : ''}. Edit the steps to change how features ship.\n`
}

const settingsJson = (setupCommand: string) => JSON.stringify({ setupCommand }, null, 2) + '\n'

/** The files `Instantiate B-aide` adds: only those `tip` doesn't already have. */
async function scaffolding(dir: string, complete: string, tip: string | null, setupCommand: string): Promise<FileChange[]> {
  const wanted: FileChange[] = [
    { path: 'b-aide/README.md', content: README },
    { path: 'b-aide/rules/publish/feature/SKILL.md', content: await featureRule(dir, complete) },
    ...(setupCommand.trim() ? [{ path: 'b-aide/settings.json', content: settingsJson(setupCommand.trim()) }] : []),
  ]
  if (!tip) return wanted
  const missing: FileChange[] = []
  for (const file of wanted) if (!(await pathExists(dir, tip, file.path))) missing.push(file)
  // An existing rules folder means rules were set up already; don't add a second default
  if (await pathExists(dir, tip, 'b-aide/rules/publish')) return missing.filter((f) => !f.path.startsWith('b-aide/rules/'))
  return missing
}

const INSTANTIATE = commitMessage('Instantiate B-aide')

export type SetUpResult = { initialized: boolean; commit: string | null; branch: string }

/**
 * Set up: start a repository if the folder isn't one, then commit the scaffolding to `complete`.
 * `complete` defaults to the checked-out branch. Re-running writes nothing new.
 */
export async function setUpProject(dir: string, complete: string | undefined, setupCommand: string): Promise<SetUpResult> {
  let initialized = false
  if ((await gitMaybe(dir, ['rev-parse', '--is-inside-work-tree'])) !== 'true') {
    await initRepository(dir, setupCommand)
    return { initialized: true, commit: await revParse(dir, 'HEAD'), branch: 'main' }
  }
  const branch = complete || (await gitMaybe(dir, ['branch', '--show-current']))
  if (!branch) throw new Error('No branch is checked out. Pick the complete branch.')
  if (!(await revParse(dir, branch))) throw new Error(`${branch} has no commits yet. Commit your files first.`)
  const commit = await commitToBranch(dir, branch, (tip) => scaffolding(dir, branch, tip, setupCommand), INSTANTIATE)
  return { initialized, commit, branch }
}

/**
 * A folder that isn't a repository (planning/language.md, Any folder): `git init` on `main`,
 * what the folder holds committed as `Initial files` (respecting any `.gitignore`), then the
 * scaffolding. An empty folder gets the scaffolding as its first commit.
 */
async function initRepository(dir: string, setupCommand: string) {
  await git(dir, ['init', '--quiet', '--initial-branch=main'])
  const hasFiles = readdirSync(dir).some((name) => name !== '.git')
  if (hasFiles) {
    await git(dir, ['add', '--all'])
    if (await gitMaybe(dir, ['diff', '--cached', '--quiet']) === null) {
      await git(dir, ['commit', '--quiet', '-F', '-'], { input: commitMessage('Initial files') })
    }
  }
  const tip = await revParse(dir, 'HEAD')
  if (tip) {
    await commitToBranch(dir, 'main', (t) => scaffolding(dir, 'main', t, setupCommand), INSTANTIATE)
    return
  }
  // No commit yet: write the scaffolding into the folder and make it the first commit
  for (const file of await scaffolding(dir, 'main', null, setupCommand)) {
    const target = path.join(dir, file.path)
    mkdirSync(path.dirname(target), { recursive: true })
    if (!existsSync(target)) writeFileSync(target, file.content ?? '')
  }
  await git(dir, ['add', 'b-aide'])
  await git(dir, ['commit', '--quiet', '-F', '-'], { input: INSTANTIATE })
}

/** The setup command committed in `b-aide/settings.json` on `complete`, or `''` when there's none. */
export async function committedSetupCommand(dir: string, complete: string) {
  const text = await showFile(dir, complete, 'b-aide/settings.json')
  if (!text) return ''
  try {
    return String((JSON.parse(text) as { setupCommand?: unknown }).setupCommand ?? '')
  } catch {
    return ''
  }
}

/**
 * Commits an edited setup command to `complete` (planning/language.md: written only as a commit
 * on `complete`, as you). An empty command removes the file, going back to the suggestion.
 */
export async function commitSetupCommand(dir: string, complete: string, setupCommand: string) {
  const command = setupCommand.trim()
  return commitToBranch(
    dir,
    complete,
    () => [{ path: 'b-aide/settings.json', content: command ? settingsJson(command) : null }],
    commitMessage(command ? 'Set the setup command' : 'Use the suggested setup command'),
  )
}
