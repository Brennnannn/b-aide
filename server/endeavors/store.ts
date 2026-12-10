import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { DialogueTurn, LayoutEntry } from '../../shared/api-types'
import { projectSettings } from '../config'
import { advance, commitMessage, commitTree, git, gitMaybe, lines, revParse, showFile } from '../git'
import { readState, runKey, updateState } from '../state'
import { artifactFileName, computeLayout, conversationFileName, fileName, fileOf, isNodeFile, layoutFromFiles, parentOf, parseTree, renderTree, rootOf, type Tree } from './format'

/**
 * Where a project's endeavors are and how they're read and written: each root's files under
 * `b-aide/endeavors/<root>/`, read from its endeavor worktree when there is one (Dialogues and
 * finalized-but-uncommitted children are on disk there), otherwise from its branch, otherwise
 * from `complete` once it's signed off.
 */

export const ENDEAVORS_DIR = 'b-aide/endeavors'
export const endeavorBranch = (root: string) => `b-aide/${root}`
export const LAYOUT_BRANCH = 'b-aide/_layout'
const ZERO = '0000000000000000000000000000000000000000'

/** The project's complete branch: the one picked in Settings, or the folder's checked-out branch. */
export async function completeBranch(dir: string): Promise<string> {
  const picked = projectSettings(dir)?.completeBranch
  if (picked) return picked
  const current = await gitMaybe(dir, ['branch', '--show-current'])
  if (!current) throw new Error('No complete branch: pick one in Settings > Projects.')
  return current
}

const rootFolder = (root: string) => `${ENDEAVORS_DIR}/${root}`

/** The endeavor worktree's folder for a root, if B-aide made one and it's still there. */
export function endeavorWorktree(dir: string, root: string): string | null {
  const record = readState(dir).worktrees[root]
  return record && existsSync(record.path) ? record.path : null
}

/**
 * The worktree a run works in: a consolidated unit's own (`<top>@<pipe>`, decided 2026-12-09:
 * one per consolidated unit, shared by the pipes that act on it in turn), else its root's.
 */
export function unitWorktree(dir: string, unit: string): string | null {
  if (!unit.includes('@')) return endeavorWorktree(dir, rootOf(unit))
  const record = readState(dir).worktrees[unit]
  return record && existsSync(record.path) ? record.path : null
}

/**
 * The key of the worktree a pipe's run on a unit works in: the unit's, or the run's own `space`
 * (a redo beside a paused thrower that holds the unit's worktree, decided 2026-12-10).
 */
export const runSpace = (dir: string, pipe: string, unit: string) => readState(dir).pipeRuns[runKey(pipe, unit)]?.space ?? unit

/**
 * The file holding a unit's work (`B_AIDE_ARTIFACT`, decided 2026-12-09), repo-relative: a
 * consolidation's `<top>.<pipe>.md`, or the file a node unit's node is written in.
 */
export async function artifactPath(dir: string, unit: string): Promise<string> {
  const root = rootOf(unit)
  if (unit.includes('@')) return `${rootFolder(root)}/${artifactFileName(unit)}`
  const files = await readRootFiles(dir, root)
  return `${rootFolder(root)}/${fileName(fileOf(layoutFromFiles(Object.keys(files)), unit))}`
}

/** Every root endeavor: those with an endeavor branch, and those already on `complete`. */
export async function listRoots(dir: string): Promise<string[]> {
  const branches = lines(await gitMaybe(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/b-aide/']))
    .map((b) => b.slice('b-aide/'.length))
    .filter((name) => /^[a-z0-9][a-z0-9-]*$/.test(name))
  const complete = await completeBranch(dir)
  const signedOff = lines(await gitMaybe(dir, ['ls-tree', '--name-only', `${complete}:${ENDEAVORS_DIR}`]))
  return [...new Set([...branches, ...signedOff])]
}

/** Where a root's files are read from: a folder on disk, or a commit. */
type Source = { kind: 'folder'; path: string } | { kind: 'commit'; rev: string }

async function sourceFor(dir: string, root: string): Promise<Source | null> {
  const worktree = endeavorWorktree(dir, root)
  if (worktree) return { kind: 'folder', path: path.join(worktree, rootFolder(root)) }
  if (await revParse(dir, endeavorBranch(root))) return { kind: 'commit', rev: endeavorBranch(root) }
  // Signed off, with a pipe after the merge working: its worktree holds the root's files and its conversation
  const after = unitWorktree(dir, `${root}@sign-off`)
  if (after && existsSync(path.join(after, rootFolder(root)))) return { kind: 'folder', path: path.join(after, rootFolder(root)) }
  const complete = await completeBranch(dir)
  if (await gitMaybe(dir, ['cat-file', '-e', `${complete}:${rootFolder(root)}`]) !== null) return { kind: 'commit', rev: complete }
  return null
}

/** Every file of a root (name → content), dialogue and plan files included. */
export async function readRootFiles(dir: string, root: string): Promise<Record<string, string>> {
  const source = await sourceFor(dir, root)
  if (!source) return {}
  if (source.kind === 'folder') {
    if (!existsSync(source.path)) return {}
    return Object.fromEntries(readdirSync(source.path).filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(path.join(source.path, f), 'utf8')]))
  }
  const names = lines(await gitMaybe(dir, ['ls-tree', '--name-only', `${source.rev}:${rootFolder(root)}`]))
  const files: Record<string, string> = {}
  for (const name of names) files[name] = (await showFile(dir, source.rev, `${rootFolder(root)}/${name}`)) ?? ''
  return files
}

export async function loadTree(dir: string, root: string) {
  return parseTree(root, await readRootFiles(dir, root))
}

/** Marks files B-aide wrote in a worktree and hasn't committed, so a hand-edit check leaves them out. */
export function notePending(dir: string, worktree: string, files: string[], add: boolean) {
  updateState(dir, (state) => {
    const current = new Set(state.pending[worktree] ?? [])
    for (const f of files) add ? current.add(f) : current.delete(f)
    state.pending[worktree] = [...current]
  })
}

/**
 * Writes a root's tree into its endeavor worktree, with code deciding the split from the files
 * there now. Files that are no longer split out are removed. Returns the repo-relative paths it
 * changed, which stay uncommitted until B-aide commits them (a finalize).
 */
export function writeTree(dir: string, tree: Tree): string[] {
  const worktree = endeavorWorktree(dir, tree.rootId)
  if (!worktree) throw new Error(`${tree.rootId} has no endeavor worktree.`)
  const folder = path.join(worktree, rootFolder(tree.rootId))
  mkdirSync(folder, { recursive: true })
  const existing = readdirSync(folder).filter((f) => f.endsWith('.md'))
  const layout = computeLayout(tree, layoutFromFiles(existing))
  const files = renderTree(tree, layout)
  const changed: string[] = []
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(folder, name)
    if (existsSync(target) && readFileSync(target, 'utf8') === content) continue
    writeFileSync(target, content)
    changed.push(`${rootFolder(tree.rootId)}/${name}`)
  }
  for (const name of existing) {
    if (!isNodeFile(name) || name in files) continue
    rmSync(path.join(folder, name))
    changed.push(`${rootFolder(tree.rootId)}/${name}`)
  }
  notePending(dir, worktree, changed, true)
  return changed
}

// ---- Dialogues ----

const TURN = /^\*\*([^*\n]+):\*\*\s?/
const FINDINGS = /<details><summary>Findings<\/summary>\s*([\s\S]*?)\s*<\/details>\s*$/

/** The name your turns carry: the project's git identity. */
export async function yourName(dir: string) {
  return (await gitMaybe(dir, ['config', 'user.name'])) || 'You'
}

/** A Dialogue's turns, parsed from its file; `null` when there's no Dialogue. */
export function parseDialogue(text: string | undefined): DialogueTurn[] | null {
  if (text === undefined) return null
  const turns: DialogueTurn[] = []
  for (const line of text.split(/\r?\n/)) {
    const start = line.match(TURN)
    if (start) {
      const name = start[1]!.trim()
      turns.push({ who: name === 'Claude' ? 'claude' : name === 'B-aide' ? 'code' : 'you', name, text: line.slice(start[0].length) })
    } else if (turns.length) turns[turns.length - 1]!.text += `\n${line}`
  }
  for (const turn of turns) {
    turn.text = turn.text.trim()
    const findings = turn.text.match(FINDINGS)
    if (findings) {
      turn.findings = findings[1]!.trim()
      turn.text = turn.text.slice(0, findings.index).trim()
    }
  }
  return turns
}

export function renderTurn(turn: Pick<DialogueTurn, 'name' | 'text' | 'findings'>) {
  const findings = turn.findings?.trim() ? `\n\n<details><summary>Findings</summary>\n\n${turn.findings.trim()}\n\n</details>` : ''
  return `**${turn.name}:** ${turn.text.trim()}${findings}`
}

/** The path of a run's conversation file in the endeavor worktree: `<unit>.<pipe>.dialogue.md` beside the unit's top node. */
export function conversationPath(dir: string, unit: string, pipe: string) {
  const root = rootOf(unit)
  // After the merge a pipe's conversation is kept in its own worktree, detached at complete
  const worktree = endeavorWorktree(dir, root) ?? (unit.includes('@') ? unitWorktree(dir, unit) : null)
  if (!worktree) throw new Error(`${root} has no endeavor worktree.`)
  const name = conversationFileName(unit, pipe)
  return { worktree, file: path.join(worktree, rootFolder(root), name), rel: `${rootFolder(root)}/${name}` }
}

/** Appends a turn to a run's conversation, opening the file (with its link up to the unit's top node) if needed. */
export function appendTurn(dir: string, tree: Tree, unit: string, pipe: string, turn: Pick<DialogueTurn, 'name' | 'text' | 'findings'>) {
  const { worktree, file, rel } = conversationPath(dir, unit, pipe)
  const top = unit.split('@')[0]!
  const node = tree.nodes.get(top)
  const existing = existsSync(file) ? readFileSync(file, 'utf8').replace(/\s+$/, '') : `↑ [${node?.title ?? top}](${fileName(top)})`
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${existing}

${renderTurn(turn)}
`)
  notePending(dir, worktree, [rel], true)
}

/** A run's conversation turns from its file on disk; empty when there's none. */
export function readConversation(dir: string, unit: string, pipe: string): DialogueTurn[] {
  const { file } = conversationPath(dir, unit, pipe)
  return existsSync(file) ? (parseDialogue(readFileSync(file, 'utf8')) ?? []) : []
}

// ---- Commits on the endeavor branch ----

/**
 * **Record** in the endeavor worktree: commits exactly `files` (repo-relative; deletions
 * included) on the endeavor branch, as you, with B-aide's trailers. Planning commits are the
 * only commits made there, and only code makes them.
 */
export async function commitInEndeavor(dir: string, root: string, files: string[], message: string): Promise<string | null> {
  const worktree = endeavorWorktree(dir, root)
  if (!worktree || !files.length) return null
  await git(worktree, ['add', '--all', '--', ...files])
  if ((await gitMaybe(worktree, ['diff', '--cached', '--quiet'])) !== null) return null
  await git(worktree, ['commit', '--quiet', '-F', '-', '--', ...files], { input: message })
  notePending(dir, worktree, files, false)
  return git(worktree, ['rev-parse', 'HEAD'])
}

// ---- The sidebar layout (planning/language.md, Folders) ----

/** `layout.json` from the `b-aide/_layout` branch; empty when there isn't one yet. */
export async function readLayout(dir: string): Promise<LayoutEntry[]> {
  const text = await showFile(dir, LAYOUT_BRANCH, 'layout.json')
  if (!text) return []
  try {
    return JSON.parse(text) as LayoutEntry[]
  } catch {
    return []
  }
}

/**
 * Commits a new `layout.json` to `b-aide/_layout` without checking it out: the branch holds
 * nothing else and is never merged. Creates the branch on the first move.
 */
export async function writeLayout(dir: string, entries: LayoutEntry[]) {
  const content = JSON.stringify(entries, null, 2) + '\n'
  const message = commitMessage('Arrange endeavors')
  for (let attempt = 0; attempt < 2; attempt++) {
    const tip = await revParse(dir, LAYOUT_BRANCH)
    let commit: string | null
    if (tip) commit = await commitTree(dir, tip, [{ path: 'layout.json', content }], message)
    else {
      const blob = await git(dir, ['hash-object', '-w', '--stdin'], { input: content })
      const tree = await git(dir, ['mktree'], { input: `100644 blob ${blob}\tlayout.json\n` })
      commit = await git(dir, ['commit-tree', tree, '-F', '-'], { input: message })
    }
    if (!commit) return
    try {
      await advance(dir, LAYOUT_BRANCH, tip ?? ZERO, commit)
      return
    } catch (error) {
      if (attempt === 1) throw error
    }
  }
}

/** A root's ID is its slug: lowercase letters, digits and dashes from the title, unique among the project's roots. */
export async function slugFor(dir: string, title: string) {
  const base =
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'endeavor'
  const taken = new Set(await listRoots(dir))
  let slug = base
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
  return slug
}

export { parentOf, rootOf }
