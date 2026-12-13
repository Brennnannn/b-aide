import path from 'node:path'
import type { CopyChoice, CopyChoices, CopyDiff, CopyDirection, CopyPlan, CopyResult, CopyRow, LibraryItemKind, LibraryLink } from '../../shared/api-types'
import { SIGN_OFF, SLUG, type CopiedFrom, type Pipeline, type PipelineCatalog } from '../../shared/pipeline'
import { AdvanceError, advance, checkedOutBranches, commitMessage, commitTree, gitMaybe, lines, revParse, showFile, type FileChange } from '../git'
import { completeBranch } from '../endeavors/store'
import { emit } from '../events'
import { pipelinesDir, pipesDir, readCatalog, rulesDir } from '../pipeline/catalog'
import { pipelineText } from '../pipeline/edit'
import { deletionBlockers } from '../pipes/store'
import { rewriteRulesList } from '../rules/save'
import { isLibrary, libraryChanged, libraryDir, ready, sameVersion, withLibraryLock } from './repo'

/**
 * Copying between a project and your library (planning/pipeline-build.md, chunk 12, decided
 * 2026-12-13): copy, not link. A pipe carries the rules it lists, and a pipeline its pipes and
 * their rules. Every ID the other side already uses is a row you choose for (use its own,
 * replace it, or copy in under a new ID); a copy of the same thing is preset to use its own.
 * Nothing is written until you confirm; then one commit on each side that changes: the copy on
 * the receiving side, and, saving to your library, the project's `copiedFrom` labels.
 */

const refuse = (message: string) => Object.assign(new Error(message), { status: 409 })

type Side = { dir: string; tip: string | null; catalog: PipelineCatalog; label: string }

async function side(dir: string, label: string): Promise<Side> {
  if (isLibrary(dir)) await ready()
  const catalog = await readCatalog(dir)
  return { dir, tip: catalog.commit, catalog, label }
}

const pipelineFile = (dir: string, id: string) => `${pipelinesDir(dir)}/${id}.md`
const pipeFolder = (dir: string, id: string) => `${pipesDir(dir)}/${id}/`
const ruleFolder = (dir: string, name: string) => `${rulesDir(dir)}/${name}/`

/** Every file under a folder at the side's tip: path relative to the folder, and content. */
async function filesUnder(s: Side, folder: string): Promise<{ rel: string; content: string }[]> {
  if (!s.tip) return []
  const paths = lines(await gitMaybe(s.dir, ['ls-tree', '-r', '--name-only', s.tip, '--', folder]))
  return Promise.all(paths.map(async (p) => ({ rel: p.slice(folder.length), content: (await showFile(s.dir, s.tip!, p)) ?? '' })))
}

const read = (s: Side, file: string) => (s.tip ? showFile(s.dir, s.tip, file) : Promise.resolve(null))

// ---- Frontmatter edits ----

/** Frontmatter lines and where they end, or `null` when the text has none. */
function frontmatterLines(text: string): { lines: string[]; end: number } | null {
  const all = text.split('\n')
  if (all[0]?.trim() !== '---') return null
  const end = all.findIndex((l, i) => i > 0 && l.trim() === '---')
  return end < 0 ? null : { lines: all, end }
}

/**
 * `copiedFrom:` set or removed, the rest of the file as written. It goes where the pages write
 * it, so a later Save doesn't move it: last in a pipe's frontmatter, before `pipes:` in a pipeline's.
 */
export function setCopiedFrom(text: string, from: CopiedFrom | null): string {
  const fm = frontmatterLines(text)
  if (!fm) return text
  const kept = fm.lines.filter((l, i) => !(i > 0 && i < fm.end && /^copiedFrom\s*:/.test(l)))
  if (!from) return kept.join('\n')
  const end = kept.findIndex((l, i) => i > 0 && l.trim() === '---')
  const pipesAt = kept.findIndex((l, i) => i > 0 && i < end && /^pipes\s*:/.test(l))
  kept.splice(pipesAt >= 0 ? pipesAt : end, 0, `copiedFrom: { library: ${from.library}, version: ${from.version} }`)
  return kept.join('\n')
}

/** A rule's `SKILL.md` with its `name:` (if it has one) made to match a new folder name. */
function renameSkill(text: string, name: string): string {
  const fm = frontmatterLines(text)
  if (!fm) return text
  return fm.lines.map((l, i) => (i > 0 && i < fm.end && /^name\s*:/.test(l) ? `name: ${name}` : l)).join('\n')
}

/** What two copies are compared on: the file without its `copiedFrom` (and, for a pipeline, `default`), line endings as LF. */
function normal(text: string | null, kind: LibraryItemKind): string {
  if (text === null) return ''
  const lf = text.replace(/\r\n/g, '\n')
  const fm = frontmatterLines(lf)
  if (!fm) return lf
  return fm.lines.filter((l, i) => !(i > 0 && i < fm.end && (/^copiedFrom\s*:/.test(l) || (kind === 'pipeline' && /^default\s*:/.test(l))))).join('\n')
}

// ---- What a side has ----

async function itemText(s: Side, kind: LibraryItemKind, id: string): Promise<string | null> {
  if (kind === 'pipeline') return read(s, pipelineFile(s.dir, id))
  if (kind === 'pipe') {
    const files = await filesUnder(s, pipeFolder(s.dir, id))
    return files.length ? files.map((f) => `${f.rel}\n${f.rel === 'pipe.md' ? normal(f.content, 'pipe') : f.content.replace(/\r\n/g, '\n')}`).join('\n\0\n') : null
  }
  const files = await filesUnder(s, ruleFolder(s.dir, id))
  return files.length ? files.map((f) => `${f.rel}\n${f.content.replace(/\r\n/g, '\n')}`).join('\n\0\n') : null
}

const exists = (s: Side, kind: LibraryItemKind, id: string) =>
  kind === 'pipeline'
    ? s.catalog.pipelines.some((p) => p.id === id)
    : kind === 'pipe'
      ? s.catalog.pipes.some((p) => p.id === id) && (id !== SIGN_OFF || Boolean(s.tip))
      : s.catalog.rules.some((r) => r.source === 'project' && r.name === id)

/** Sign-off is on every pipeline; it's only carried when a side has settings for it (a file). */
async function hasPipeFile(s: Side, id: string) {
  return s.tip ? (await gitMaybe(s.dir, ['cat-file', '-e', `${s.tip}:${pipeFolder(s.dir, id)}pipe.md`])) !== null : false
}

const copiedFromOf = (s: Side, kind: LibraryItemKind, id: string): CopiedFrom | null =>
  kind === 'pipeline' ? (s.catalog.pipelines.find((p) => p.id === id)?.copiedFrom ?? null) : kind === 'pipe' ? (s.catalog.pipes.find((p) => p.id === id)?.copiedFrom ?? null) : null

const nameOf = (s: Side, kind: LibraryItemKind, id: string) =>
  kind === 'pipeline' ? (s.catalog.pipelines.find((p) => p.id === id)?.name ?? id) : kind === 'pipe' ? (s.catalog.pipes.find((p) => p.id === id)?.name ?? id) : id

async function usedBy(t: Side, kind: LibraryItemKind, id: string): Promise<string[]> {
  if (kind === 'rule') return t.catalog.pipes.filter((p) => p.rules.includes(id)).map((p) => `pipe ${p.name}`)
  if (kind === 'pipeline') return []
  const pipelines = t.catalog.pipelines.filter((p) => p.pipes.some((s) => s.pipe === id)).map((p) => `pipeline ${p.name}`)
  const roots = isLibrary(t.dir) ? [] : (await deletionBlockers(t.dir, id)).roots.map((r) => `${r.title} (running)`)
  return [...pipelines, ...roots]
}

function freeId(t: Side, kind: LibraryItemKind, id: string) {
  for (let n = 2; ; n++) if (!exists(t, kind, `${id}-${n}`)) return `${id}-${n}`
}

// ---- The plan ----

type Built = { plan: CopyPlan; source: Side; target: Side; pipelineId: string | null; pipeIds: string[]; rulesOf: Map<string, string[]> }

async function build(direction: CopyDirection, project: string, kind: 'pipeline' | 'pipe', id: string, forDialog = true): Promise<Built> {
  const projectLabel = path.basename(project)
  const [source, target] = direction === 'to-library' ? [await side(project, projectLabel), await side(libraryDir, 'your library')] : [await side(libraryDir, 'your library'), await side(project, projectLabel)]
  if (!exists(source, kind, id)) throw refuse(`There's no ${kind} \`${id}\` in ${source.label}.`)
  let pipeIds: string[]
  if (kind === 'pipeline') {
    const pipeline = source.catalog.pipelines.find((p) => p.id === id)!
    pipeIds = []
    for (const step of pipeline.pipes) if (step.pipe !== SIGN_OFF || (await hasPipeFile(source, SIGN_OFF))) pipeIds.push(step.pipe)
  } else pipeIds = [id]
  const missing = pipeIds.filter((p) => !source.catalog.pipes.some((x) => x.id === p))
  if (missing.length) throw refuse(`${source.label} has no ${missing.map((m) => `\`${m}\``).join(', ')}, which ${id} lists.`)
  const rulesOf = new Map(pipeIds.map((p) => [p, source.catalog.pipes.find((x) => x.id === p)?.rules ?? []]))
  const ruleNames = [...new Set([...rulesOf.values()].flat())].sort()
  const absent = ruleNames.filter((r) => !exists(source, 'rule', r))
  if (absent.length) throw refuse(`${source.label} has no rule ${absent.map((m) => `\`${m}\``).join(', ')}, which its pipes list. Untick it or add it first.`)

  const row = async (k: LibraryItemKind, itemId: string, primary: boolean): Promise<CopyRow> => {
    const base = { key: `${k}:${itemId}`, kind: k, id: itemId, name: nameOf(source, k, itemId), primary, usedBy: [] as string[], suggested: itemId }
    if (!exists(target, k, itemId) || (k === 'pipe' && itemId === SIGN_OFF && !(await hasPipeFile(target, SIGN_OFF)))) return { ...base, state: 'new', choices: [], preset: null }
    const same = normal(await itemText(source, k, itemId), k) === normal(await itemText(target, k, itemId), k)
    if (same) return { ...base, state: 'same', choices: [], preset: null }
    const linked = direction === 'to-project' ? copiedFromOf(target, k, itemId)?.library === itemId : copiedFromOf(source, k, itemId)?.library === itemId
    const choices: CopyChoice[] = (primary ? ['replace', 'rename'] : ['keep', 'replace', 'rename']).filter((c) => !(c === 'rename' && itemId === SIGN_OFF)) as CopyChoice[]
    return {
      ...base,
      state: linked ? 'linked' : 'different',
      choices,
      preset: linked ? (primary ? 'replace' : 'keep') : itemId === SIGN_OFF && primary ? 'replace' : null,
      // Only the dialog names what else uses it, and that reads every running endeavor
      usedBy: forDialog ? await usedBy(target, k, itemId) : [],
      suggested: freeId(target, k, itemId),
    }
  }

  const rows: CopyRow[] = []
  if (kind === 'pipeline') rows.push(await row('pipeline', id, true))
  for (const p of pipeIds) rows.push(await row('pipe', p, kind === 'pipe'))
  for (const r of ruleNames) rows.push(await row('rule', r, false))

  const plan: CopyPlan = { direction, project, projectLabel, kind, id, name: nameOf(source, kind, id), rows, diffs: forDialog ? await diffs(direction, source, target, kind, id, projectLabel) : [] }
  return { plan, source, target, pipelineId: kind === 'pipeline' ? id : null, pipeIds, rulesOf }
}

/** The pressed item's main file, both ways: since the version it was copied at when it's a copy, else what the other side has against what it would get. */
async function diffs(direction: CopyDirection, source: Side, target: Side, kind: 'pipeline' | 'pipe', id: string, projectLabel: string): Promise<CopyDiff[]> {
  const fileIn = (s: Side) => (kind === 'pipeline' ? pipelineFile(s.dir, id) : `${pipeFolder(s.dir, id)}pipe.md`)
  const now = async (s: Side) => normal(await read(s, fileIn(s)), kind)
  const [project, library] = direction === 'to-library' ? [source, target] : [target, source]
  const link = copiedFromOf(project, kind, id)
  if (link && link.library === id && exists(library, kind, id)) {
    const base = normal(await showFile(libraryDir, link.version, kind === 'pipeline' ? pipelineFile(libraryDir, id) : `${pipeFolder(libraryDir, id)}pipe.md`), kind)
    if (base) {
      const lib = { title: `Your library since ${link.version}`, before: base, after: await now(library) }
      const proj = { title: `${projectLabel} since ${link.version}`, before: base, after: await now(project) }
      return direction === 'to-project' ? [lib, proj] : [proj, lib]
    }
  }
  if (exists(target, kind, id)) return [{ title: `What ${target.label} has now → what it would get`, before: await now(target), after: await now(source) }]
  return [{ title: `What it copies into ${target.label}`, before: '', after: await now(source) }]
}

export async function copyPlan(direction: CopyDirection, project: string, kind: 'pipeline' | 'pipe', id: string): Promise<CopyPlan> {
  return (await build(direction, project, kind, id)).plan
}

// ---- Applying it ----

/** One commit on the side's branch (`complete`, or your library's `main`), as every Save makes one. */
async function commitOn(dir: string, changes: FileChange[], message: string): Promise<string | null> {
  if (!changes.length) return null
  // Your library's advance merges into ~/.b-aide's own index, so it waits its turn there
  return isLibrary(dir) ? withLibraryLock(() => commitOnNow(dir, changes, message)) : commitOnNow(dir, changes, message)
}

async function commitOnNow(dir: string, given: FileChange[], message: string): Promise<string | null> {
  // `git show` drops a file's last newline; every text file here ends with one
  const changes = given.map((c) => (c.content !== null && c.content && !c.content.endsWith('\n') ? { ...c, content: `${c.content}\n` } : c))
  const branch = await completeBranch(dir)
  for (let attempt = 0; ; attempt++) {
    const tip = await revParse(dir, branch)
    if (!tip) throw new Error(`${branch} has no commits.`)
    const commit = await commitTree(dir, tip, changes, message)
    if (!commit) return null
    try {
      await advance(dir, branch, tip, commit)
      if (isLibrary(dir)) libraryChanged()
      else {
        emit({ type: 'project', project: dir })
        emit({ type: 'pipes', project: dir })
      }
      return commit
    } catch (error) {
      if (error instanceof AdvanceError && error.reason === 'moved' && attempt === 0) continue
      if (error instanceof AdvanceError && error.reason === 'worktree') {
        const folder = (await checkedOutBranches(dir)).get(branch)
        const dirty = folder ? lines(await gitMaybe(folder, ['status', '--porcelain', '--', ...changes.map((c) => c.path)])).map((l) => l.slice(3)) : []
        throw refuse(dirty.length ? `Not copied: ${folder} has uncommitted changes to ${dirty.map((f) => `\`${f}\``).join(', ')}, which this writes. Commit or stash them there, then try again.` : `Not copied: ${error.message}`)
      }
      throw error
    }
  }
}

type Decision = 'copy' | 'same' | CopyChoice

const verbs: Record<Decision, string> = { copy: 'copied in', same: 'already the same', keep: 'kept the one there', replace: 'replaced the one there', rename: 'copied in as' }

export async function copyItems(direction: CopyDirection, project: string, kind: 'pipeline' | 'pipe', id: string, choices: CopyChoices): Promise<CopyResult> {
  const { plan, source, target, pipelineId, pipeIds, rulesOf } = await build(direction, project, kind, id, false)
  const toLibrary = direction === 'to-library'

  // Each row's decision and the ID it gets on the other side
  const decided = new Map<string, { decision: Decision; to: string }>()
  const taken = new Set<string>()
  for (const row of plan.rows) {
    if (row.state === 'new' || row.state === 'same') {
      decided.set(row.key, { decision: row.state === 'new' ? 'copy' : 'same', to: row.id })
      continue
    }
    const picked = choices[row.key]
    const choice = picked?.choice ?? row.preset
    if (!choice) throw refuse(`Choose what to do with ${row.kind} ${row.name}: ${target.label} has a different one called \`${row.id}\`.`)
    if (!row.choices.includes(choice)) throw refuse(`${choice} isn't a choice for ${row.kind} ${row.name}.`)
    let to = row.id
    if (choice === 'rename') {
      to = (picked?.rename ?? row.suggested).trim()
      if (!SLUG.test(to)) throw refuse(`\`${to}\` isn't an ID: use lowercase letters, digits and dashes.`)
      if (exists(target, row.kind, to) || taken.has(`${row.kind}:${to}`)) throw refuse(`${target.label} already has a ${row.kind} \`${to}\`. Choose another ID.`)
      taken.add(`${row.kind}:${to}`)
    }
    decided.set(row.key, { decision: choice, to })
  }
  const d = (k: LibraryItemKind, itemId: string) => decided.get(`${k}:${itemId}`)!
  const carried = (dec: Decision) => dec === 'copy' || dec === 'replace' || dec === 'rename'
  // A rule goes only with a pipe that goes
  const neededRules = new Set(pipeIds.filter((p) => carried(d('pipe', p).decision)).flatMap((p) => rulesOf.get(p) ?? []))

  // To a project, each copy remembers the library version it came from
  const versionOf = async (file: string) => (toLibrary ? null : ((await gitMaybe(libraryDir, ['log', '-1', '--format=%H', source.tip ?? 'HEAD', '--', file]))?.trim().slice(0, 7) ?? null))
  const fromLibrary = async (k: 'pipeline' | 'pipe', itemId: string): Promise<CopiedFrom | null> => {
    if (toLibrary) return null
    const version = await versionOf(k === 'pipeline' ? pipelineFile(libraryDir, itemId) : pipeFolder(libraryDir, itemId))
    return version ? { library: itemId, version } : null
  }

  const changes: FileChange[] = []
  const body: string[] = []
  const replaceFolder = async (to: string, files: { rel: string; content: string }[]) => {
    const there = new Set((await filesUnder(target, to)).map((f) => f.rel))
    for (const f of files) {
      changes.push({ path: `${to}${f.rel}`, content: f.content })
      there.delete(f.rel)
    }
    for (const rel of there) changes.push({ path: `${to}${rel}`, content: null })
  }
  const line = (k: LibraryItemKind, itemId: string) => {
    const { decision, to } = d(k, itemId)
    body.push(`${k[0]!.toUpperCase()}${k.slice(1)} ${itemId}: ${verbs[decision]}${decision === 'rename' ? ` ${to}` : ''}.`)
  }

  for (const name of [...neededRules].sort()) {
    const { decision, to } = d('rule', name)
    line('rule', name)
    if (!carried(decision)) continue
    const files = (await filesUnder(source, ruleFolder(source.dir, name))).map((f) => (f.rel === 'SKILL.md' && to !== name ? { ...f, content: renameSkill(f.content, to) } : f))
    await replaceFolder(ruleFolder(target.dir, to), files)
  }

  const ruleTo = (name: string) => d('rule', name).to
  const pipeTo = (p: string) => d('pipe', p).to
  const linkOnly: { kind: 'pipeline' | 'pipe'; id: string }[] = []
  for (const p of pipeIds) {
    const { decision, to } = d('pipe', p)
    line('pipe', p)
    if (decision === 'same') linkOnly.push({ kind: 'pipe', id: p })
    if (!carried(decision)) continue
    const from = await fromLibrary('pipe', p)
    const files = (await filesUnder(source, pipeFolder(source.dir, p))).map((f) => (f.rel === 'pipe.md' ? { ...f, content: setCopiedFrom(rewriteRulesList(f.content.replace(/\r\n/g, '\n'), (names) => names.map(ruleTo)), from) } : f))
    await replaceFolder(pipeFolder(target.dir, to), files)
  }

  if (pipelineId) {
    const { decision, to } = d('pipeline', pipelineId)
    line('pipeline', pipelineId)
    if (decision === 'same') linkOnly.push({ kind: 'pipeline', id: pipelineId })
    if (carried(decision)) {
      const pipeline = source.catalog.pipelines.find((p) => p.id === pipelineId)!
      const there = target.catalog.pipelines.find((p) => p.id === to)
      const next: Pipeline = {
        ...pipeline,
        id: to,
        pipes: pipeline.pipes.map((s) => ({ ...s, pipe: s.pipe === SIGN_OFF ? SIGN_OFF : pipeTo(s.pipe) })),
        default: decision === 'replace' ? Boolean(there?.default) : target.catalog.pipelines.length === 0,
        copiedFrom: await fromLibrary('pipeline', pipelineId),
      }
      changes.push({ path: pipelineFile(target.dir, to), content: pipelineText(next) })
    }
  }

  // A copy that's already the same in a project gets its label brought up to the library's version
  if (!toLibrary)
    for (const item of linkOnly) {
      const from = await fromLibrary(item.kind, item.id)
      const file = item.kind === 'pipeline' ? pipelineFile(target.dir, item.id) : `${pipeFolder(target.dir, item.id)}pipe.md`
      const text = await read(target, file)
      if (!text || !from) continue
      const now = copiedFromOf(target, item.kind, item.id)
      if (now?.library === from.library && sameVersion(now.version, from.version)) continue
      changes.push({ path: file, content: setCopiedFrom(text.replace(/\r\n/g, '\n'), from) })
    }

  const primaryTo = d(kind, id).to
  const libraryTrailer = (version: string | null) => `B-aide-Library: ${kind} ${toLibrary ? primaryTo : id}${version ? ` ${version}` : ''}`
  let libraryCommit: string | null = null
  let projectCommit: string | null = null

  if (!toLibrary) {
    const verb = d(kind, id).decision === 'copy' || d(kind, id).decision === 'rename' ? 'add' : 'update'
    const subject = `${kind === 'pipeline' ? 'Pipeline' : 'Pipe'}: ${verb} ${primaryTo} from your library`
    const version = await versionOf(kind === 'pipeline' ? pipelineFile(libraryDir, id) : pipeFolder(libraryDir, id))
    const trailers = [kind === 'pipeline' ? `B-aide-Pipeline: ${primaryTo}` : `B-aide-Pipe-Edit: ${primaryTo}`, libraryTrailer(version)]
    projectCommit = await commitOn(project, changes, commitMessage(subject, { body: body.join('\n'), trailers }))
    return { id: primaryTo, libraryCommit, projectCommit }
  }

  libraryCommit = await commitOn(libraryDir, changes, commitMessage(`Library: save ${kind} ${primaryTo} from ${plan.projectLabel}`, { body: body.join('\n'), trailers: [`B-aide-Library: ${kind} ${primaryTo}`] }))

  // The project's copies now remember the library version they match
  const refreshed = await side(libraryDir, 'your library')
  const versionIn = async (file: string) => (await gitMaybe(libraryDir, ['log', '-1', '--format=%H', refreshed.tip ?? 'HEAD', '--', file]))?.trim().slice(0, 7) ?? null
  const labels: FileChange[] = []
  const label = async (k: 'pipeline' | 'pipe', itemId: string) => {
    const { decision, to } = d(k, itemId)
    if (decision === 'keep') return
    const file = k === 'pipeline' ? pipelineFile(project, itemId) : `${pipeFolder(project, itemId)}pipe.md`
    const text = await read(source, file)
    const version = await versionIn(k === 'pipeline' ? pipelineFile(libraryDir, to) : pipeFolder(libraryDir, to))
    if (!text || !version) return
    const now = copiedFromOf(source, k, itemId)
    if (now?.library === to && sameVersion(now.version, version)) return
    labels.push({ path: file, content: setCopiedFrom(text.replace(/\r\n/g, '\n'), { library: to, version }) })
  }
  for (const p of pipeIds) if (p !== SIGN_OFF) await label('pipe', p)
  if (pipelineId) await label('pipeline', pipelineId)
  if (labels.length) {
    const version = await versionIn(kind === 'pipeline' ? pipelineFile(libraryDir, primaryTo) : pipeFolder(libraryDir, primaryTo))
    const subject = `${kind === 'pipeline' ? 'Pipeline' : 'Pipe'}: change ${id}`
    const trailers = [kind === 'pipeline' ? `B-aide-Pipeline: ${id}` : `B-aide-Pipe-Edit: ${id}`, libraryTrailer(version)]
    projectCommit = await commitOn(project, labels, commitMessage(subject, { body: `Saved to your library as ${primaryTo} (${version}).`, trailers }))
  }
  return { id: primaryTo, libraryCommit, projectCommit }
}

// ---- A copy's link, as its page shows it ----

/** Where a project's pipe or pipeline came from in your library, and whether either side moved since. */
export async function libraryLink(project: string, kind: 'pipeline' | 'pipe', id: string, from: CopiedFrom | null | undefined): Promise<LibraryLink | null> {
  if (!from || isLibrary(project)) return null
  await ready()
  const libFile = kind === 'pipeline' ? pipelineFile(libraryDir, from.library) : `${pipeFolder(libraryDir, from.library)}pipe.md`
  const exists = (await gitMaybe(libraryDir, ['cat-file', '-e', `HEAD:${libFile}`])) !== null
  const latest = (await gitMaybe(libraryDir, ['log', '-1', '--format=%H', 'HEAD', '--', kind === 'pipeline' ? libFile : pipeFolder(libraryDir, from.library)]))?.trim() ?? null
  const base = normal(await showFile(libraryDir, from.version, libFile), kind)
  const tip = await revParse(project, await completeBranch(project))
  const here = tip ? normal(await showFile(project, tip, kind === 'pipeline' ? pipelineFile(project, id) : `${pipeFolder(project, id)}pipe.md`), kind) : ''
  // The project's rules list is in its own names; a rename on the way in shows as a change, which it is
  return { library: from.library, version: from.version, exists, newer: exists && !sameVersion(latest, from.version), changedHere: Boolean(base) && base !== here }
}

/** Your library's pipelines a project has no copy of, for New endeavor. */
export async function libraryPipelinesFor(project: string): Promise<{ id: string; name: string; default: boolean; problem?: string }[]> {
  const library = await side(libraryDir, 'your library')
  const projectCatalog = await readCatalog(project)
  const copied = new Set(projectCatalog.pipelines.map((p) => p.copiedFrom?.library).filter(Boolean))
  return library.catalog.pipelines
    .filter((p) => !copied.has(p.id))
    .map((p) => {
      const problem = library.catalog.problems.find((x) => x.level === 'error' && x.place.kind === 'pipeline' && x.place.id === p.id)
      return { id: p.id, name: p.name, default: p.default, ...(problem ? { problem: problem.message } : {}) }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}
