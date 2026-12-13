import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { PipeLooks, PipeSummary, TickableRule } from '../../shared/api-types'
import { cleanIcon } from '../../shared/icon-svg'
import { parsePipe, SIGN_OFF, signOffDefault } from '../../shared/pipeline'
import { emptyPipeDraft, pipeDraftOf, pipeText, type PipeDraft } from '../../shared/pipe-draft'
import { git, gitMaybe, lines, revParse, showFile } from '../git'
import { completeBranch, listRoots, readRootFiles } from '../endeavors/store'
import { parseTree } from '../endeavors/format'
import { rootPipeline } from '../endeavors/states'
import { pipesDir, readCatalog } from '../pipeline/catalog'
import { readState, updateState, type PipeChangeRecord } from '../state'
import { worktreePath } from '../worktree'

/**
 * Where pipes are and where a change to one is drafted (planning/pipeline-build.md, chunk 11,
 * decided 2026-12-10). A project's pipes are read from `complete`'s tip; a change to one is
 * drafted in a worktree detached there, the draft being `b-aide/pipes/<id>/pipe.md` and
 * `icon.svg`, plus your rules ticked for it (kept on the change until Save writes them to
 * `~/.b-aide/attachments.json`). The same shape as the legislator's store (server/rules/store.ts).
 */

export const pipeFile = (dir: string, id: string) => `${pipesDir(dir)}/${id}/pipe.md`
export const iconFile = (dir: string, id: string) => `${pipesDir(dir)}/${id}/icon.svg`

/** A pipe as it is in effect on `complete`: its draft, and whether it has a file (Sign-off runs without one). */
export async function pipeInEffect(dir: string, id: string): Promise<{ draft: PipeDraft; hasFile: boolean; problems: { level: 'error' | 'warning'; message: string }[] } | null> {
  const tip = await revParse(dir, await completeBranch(dir))
  const catalog = await readCatalog(dir)
  const mine = catalog.attachments[id] ?? []
  const text = tip ? await showFile(dir, tip, pipeFile(dir, id)) : null
  if (text === null) return id === SIGN_OFF ? { draft: pipeDraftOf(signOffDefault(), null, mine), hasFile: false, problems: [] } : null
  const parsed = parsePipe(id, text)
  const icon = tip ? await showFile(dir, tip, iconFile(dir, id)) : null
  const problems = catalog.problems.filter((p) => p.place.kind === 'pipe' && p.place.id === id).map((p) => ({ level: p.level, message: p.message }))
  if (!parsed.value) return { draft: { ...emptyPipeDraft(), name: id, mine }, hasFile: true, problems }
  return { draft: pipeDraftOf(parsed.value, icon === null ? null : cleanIcon(icon) || null, mine), hasFile: true, problems }
}

let looksCache: { key: string; looks: PipeLooks } | null = null

/** Every pipe's colour and icon at `complete`'s tip, for the header and the chips. Cached per tip. */
export async function pipeLooks(dir: string): Promise<PipeLooks> {
  const tip = await revParse(dir, await completeBranch(dir))
  if (!tip) return {}
  const key = `${dir}|${tip}`
  if (looksCache?.key === key) return looksCache.looks
  const catalog = await readCatalog(dir)
  const looks: PipeLooks = {}
  for (const pipe of catalog.pipes) {
    const icon = await showFile(dir, tip, iconFile(dir, pipe.id))
    looks[pipe.id] = { color: pipe.color, icon: icon === null ? null : cleanIcon(icon) || null }
  }
  looksCache = { key, looks }
  return looks
}

/** The Pipes tab's list: icon, colour, name and kind, Sign-off always there. */
export async function listPipes(dir: string): Promise<{ pipes: PipeSummary[]; problem?: string }> {
  const catalog = await readCatalog(dir)
  if (!catalog.commit) return { pipes: [], problem: `${catalog.completeBranch} has no commits yet.` }
  const looks = await pipeLooks(dir)
  const changes = Object.values(readState(dir).pipeChanges)
  const pipes = catalog.pipes
    .map((p) => ({ id: p.id, name: p.name, kind: p.kind, color: p.color, icon: looks[p.id]?.icon ?? null, change: changes.find((c) => c.pipe === p.id)?.id ?? null }))
    .sort((a, b) => Number(a.id === SIGN_OFF) - Number(b.id === SIGN_OFF) || a.name.localeCompare(b.name))
  return { pipes }
}

/** The rules a pipe's page can tick: the project's, and yours. */
export async function tickableRules(dir: string): Promise<{ project: TickableRule[]; yours: TickableRule[] }> {
  const catalog = await readCatalog(dir)
  const of = (source: 'project' | 'personal') =>
    catalog.rules
      .filter((r) => r.source === source)
      .map((r) => ({ name: r.name, kind: r.kind, description: r.description }))
      .sort((a, b) => a.name.localeCompare(b.name))
  return { project: of('project'), yours: of('personal') }
}

/**
 * What stops a pipe being deleted (decided 2026-12-10): a project pipeline that lists it (take it
 * off the row first), and an open endeavor whose snapshot lists it. An endeavor is open until
 * every pipe in its snapshot has approved every node.
 */
export async function deletionBlockers(dir: string, id: string): Promise<{ pipelines: string[]; roots: { id: string; title: string }[] }> {
  const catalog = await readCatalog(dir)
  const pipelines = catalog.pipelines.filter((p) => p.pipes.some((s) => s.pipe === id)).map((p) => p.name)
  // Each root reads its own files and snapshot: in parallel, since every read is a git call
  const found = await Promise.all(
    (await listRoots(dir).catch(() => [] as string[])).map(async (root) => {
      try {
        const files = await readRootFiles(dir, root)
        const { tree } = parseTree(root, files)
        const { snapshot, state } = await rootPipeline(dir, root, tree, files)
        if (!snapshot?.pipes.some((p) => p.id === id)) return null
        const open = !state || [...state.strips.values()].some((strip) => strip.segments.some((s) => s.state !== 'approved'))
        return open ? { id: root, title: tree.nodes.get(root)?.title ?? root } : null
      } catch {
        // A root that can't be read can't hold the pipe either way; skip it
        return null
      }
    }),
  )
  const roots = found.filter((r): r is { id: string; title: string } => r !== null)
  return { pipelines, roots }
}

/** Project rules only this pipe lists: unattached once it goes. */
export async function rulesLeftUnattached(dir: string, id: string): Promise<string[]> {
  const catalog = await readCatalog(dir)
  const pipe = catalog.pipes.find((p) => p.id === id)
  if (!pipe) return []
  return pipe.rules.filter((r) => !catalog.pipes.some((p) => p.id !== id && p.rules.includes(r)))
}

/** The last commit on `complete` that changed the pipe's folder: the version a run is built from. */
export async function pipeVersion(dir: string, id: string): Promise<string | undefined> {
  const branch = await completeBranch(dir)
  return (await gitMaybe(dir, ['log', '-1', '--format=%h', branch, '--', `${pipesDir(dir)}/${id}/`]))?.trim() || undefined
}

// ---- The draft ----

/** The draft's pipes folder in its worktree: `b-aide/pipes` in a project, `pipes` in your library. */
const pipesIn = (record: PipeChangeRecord) => record.pipesDir ?? 'b-aide/pipes'
const folderOf = (record: PipeChangeRecord) => path.join(record.worktree, pipesIn(record), record.folder)

/** The draft as its files are now (or as you left it, before a new pipe has a name). */
/**
 * A workspace file's text with LF line endings: on Windows git's autocrlf checks the worktree out
 * with CRLF, which would show every line as changed and commit CRLF into complete.
 */
const readText = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

export function readDraft(record: PipeChangeRecord): PipeDraft {
  if (!record.folder) return { ...(record.unnamed ?? emptyPipeDraft()), mine: record.mine }
  const folder = folderOf(record)
  const text = existsSync(path.join(folder, 'pipe.md')) ? readText(path.join(folder, 'pipe.md')) : null
  const icon = existsSync(path.join(folder, 'icon.svg')) ? cleanIcon(readText(path.join(folder, 'icon.svg'))) : ''
  if (text === null) return { ...(record.seen ?? (record.folder === SIGN_OFF ? pipeDraftOf(signOffDefault(), null, []) : emptyPipeDraft())), icon, mine: record.mine }
  const parsed = parsePipe(record.folder, text).value
  return parsed ? pipeDraftOf(parsed, icon || null, record.mine) : { ...(record.seen ?? emptyPipeDraft()), icon, mine: record.mine }
}

/** What `pipe.md` in the draft says when it doesn't parse (a hand edit in the worktree). */
export function draftReadProblems(record: PipeChangeRecord) {
  if (!record.folder) return []
  const file = path.join(folderOf(record), 'pipe.md')
  if (!existsSync(file)) return []
  return parsePipe(record.folder, readText(file)).problems.filter((p) => p.level === 'error').map((p) => ({ level: p.level, message: p.message }))
}

/** Writes a draft into its folder, whole. A new pipe's folder follows its name. Returns the record's folder. */
export function writeDraft(record: PipeChangeRecord, draft: PipeDraft, folder: string): string {
  record.mine = [...draft.mine]
  if (!folder) {
    record.unnamed = draft
    return ''
  }
  if (record.folder && record.folder !== folder) rmSync(folderOf(record), { recursive: true, force: true })
  const target = path.join(record.worktree, pipesIn(record), folder)
  mkdirSync(target, { recursive: true })
  // Sign-off's settings, untouched, need no file: it runs on B-aide's defaults
  writeFileSync(path.join(target, 'pipe.md'), pipeText(draft))
  const icon = cleanIcon(draft.icon)
  if (icon) writeFileSync(path.join(target, 'icon.svg'), icon + '\n')
  else rmSync(path.join(target, 'icon.svg'), { force: true })
  delete record.unnamed
  return folder
}

/** The draft's files, repo-relative, for Save: `pipe.md` and `icon.svg` (absent ones as deletions). */
export function draftFiles(record: PipeChangeRecord): { path: string; content: string | null }[] {
  const folder = folderOf(record)
  const read = (name: string) => (existsSync(path.join(folder, name)) ? readText(path.join(folder, name)) : null)
  return [
    { path: `${pipesIn(record)}/${record.folder}/pipe.md`, content: read('pipe.md') },
    { path: `${pipesIn(record)}/${record.folder}/icon.svg`, content: read('icon.svg') },
  ]
}

// ---- The working folder ----

export async function openWorkspace(dir: string, id: string): Promise<{ worktree: string; base: string }> {
  const tip = await revParse(dir, await completeBranch(dir))
  if (!tip) throw new Error('The project’s complete branch has no commits yet.')
  const worktree = worktreePath(dir, `pipe-${id}`)
  if (!existsSync(worktree)) {
    mkdirSync(path.dirname(worktree), { recursive: true })
    await git(dir, ['worktree', 'add', '--quiet', '--detach', worktree, tip])
  }
  return { worktree, base: tip }
}

export async function closeWorkspace(dir: string, worktree: string) {
  await gitMaybe(dir, ['worktree', 'remove', '--force', worktree])
  rmSync(worktree, { recursive: true, force: true })
  await gitMaybe(dir, ['worktree', 'prune'])
}

const treeAt = (dir: string, rev: string, id: string) => gitMaybe(dir, ['rev-parse', '--verify', '--quiet', `${rev}:${pipesDir(dir)}/${id}`])

/**
 * Takes `complete` in (before every turn and at Save): the worktree moves to `complete`'s tip
 * with the draft kept. Returns what to tell the plumber when the pipe itself changed on
 * `complete` since the draft's base, so it redoes its change on the new version.
 */
export async function takeComplete(dir: string, record: PipeChangeRecord): Promise<string | null> {
  if (!record.base) return null
  const tip = await revParse(dir, await completeBranch(dir))
  if (!tip || tip === record.base) return null
  const ids = [...new Set([record.pipe, record.folder].filter((n): n is string => Boolean(n)))]
  const moved: string[] = []
  for (const id of ids) if ((await treeAt(dir, record.base, id)) !== (await treeAt(dir, tip, id))) moved.push(id)
  const kept = record.folder ? draftFiles(record) : []
  await git(record.worktree, ['checkout', '--quiet', '-f', '--detach', tip])
  for (const f of kept) {
    const full = path.join(record.worktree, f.path)
    if (f.content === null) rmSync(full, { force: true })
    else {
      mkdirSync(path.dirname(full), { recursive: true })
      writeFileSync(full, f.content)
    }
  }
  const base = record.base
  updateState(dir, (s) => {
    const r = s.pipeChanges[record.id]
    if (r) r.base = tip
  })
  record.base = tip
  if (!moved.length) return null
  const log = await gitMaybe(dir, ['log', '--format=%h %s', `${base}..${tip}`, '--', ...moved.map((n) => `${pipesDir(dir)}/${n}`)])
  return `${moved.map((n) => `\`${n}\``).join(' and ')} changed on complete since this change began:\n\n${log ?? ''}\n\nYour draft is kept as it was. Compare it with the version in effect now, and redo your change on that version before the user saves.`
}

/** The pipes on `complete`, for a new pipe's ID clash. */
export async function pipeIdsOnComplete(dir: string): Promise<string[]> {
  const tip = await revParse(dir, await completeBranch(dir))
  if (!tip) return []
  return lines(await gitMaybe(dir, ['ls-tree', '--name-only', tip, `${pipesDir(dir)}/`])).map((p) => path.posix.basename(p))
}
