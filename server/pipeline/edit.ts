import path from 'node:path'
import type { PipelinesView } from '../../shared/api-types'
import { checkPipeline, checkProject, parsePipeline, SIGN_OFF, SLUG, type Pipeline, type PipelineStep, type Problem } from '../../shared/pipeline'
import { AdvanceError, advance, checkedOutBranches, commitMessage, commitTree, gitMaybe, lines, revParse, type FileChange } from '../git'
import { completeBranch } from '../endeavors/store'
import { emit } from '../events'
import { pipelinesDir, readCatalog } from './catalog'
import { isLibrary, libraryChanged, withLibraryLock } from '../library/repo'
import { libraryLink } from '../library/copy'

/**
 * The Pipelines tab's server side (planning/pipeline-build.md, chunk 10): what the page shows,
 * and Save, Make default and Delete, each one commit on `complete` made the way the legislator's
 * Save makes one (chunk 9): `commitTree` from the tip at Save time, moved by `advance()`, authored
 * by you. New pipeline (chunk 12) makes one with only Sign-off on its row. Pipes are only
 * referenced: creating and deleting them is the Pipes tab's (chunk 11). Your library's pipelines
 * are edited the same way, on its `main`.
 */

const file = (dir: string, id: string) => `${pipelinesDir(dir)}/${id}.md`

/** The blob a pipeline's file is at `rev`, or `null` when it has none: what the page loaded, to refuse a Save over a change made since. */
async function blobOf(dir: string, rev: string, id: string): Promise<string | null> {
  return (await gitMaybe(dir, ['rev-parse', '--verify', '--quiet', `${rev}:${file(dir, id)}`]))?.trim() || null
}

/** The page's data: the project's pipelines (by name), every pipe a row can reference, and the problems. */
export async function pipelinesView(dir: string): Promise<PipelinesView> {
  const catalog = await readCatalog(dir)
  const byName = [...catalog.pipelines].sort(byNameOrder)
  const pipelines = await Promise.all(
    byName.map(async (p) => ({
      ...p,
      base: catalog.commit ? await blobOf(dir, catalog.commit, p.id) : null,
      problems: catalog.problems.filter((x) => x.place.kind === 'pipeline' && x.place.id === p.id),
      link: await libraryLink(dir, 'pipeline', p.id, p.copiedFrom),
    })),
  )
  const pipes = catalog.pipes
    .map((p) => ({ id: p.id, name: p.name, kind: p.kind, problems: catalog.problems.filter((x) => x.level === 'error' && x.place.kind === 'pipe' && x.place.id === p.id).map((x) => x.message) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return {
    project: dir,
    label: isLibrary(dir) ? 'Your library' : path.basename(dir),
    completeBranch: catalog.completeBranch,
    pipelines,
    pipes,
    problems: catalog.problems.filter((x) => x.place.kind === 'project'),
    library: isLibrary(dir),
  }
}

const byNameOrder = (a: Pipeline, b: Pipeline) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)

/** A name as YAML: plain when that reads back the same, else double-quoted. */
const yamlString = (s: string) => (/^[A-Za-z0-9][A-Za-z0-9 _.()/-]*$/.test(s) && !/^(true|false|null|yes|no|~|[0-9.]+)$/i.test(s) ? s : JSON.stringify(s))

/** A pipeline's file, in the flow style of the format's example (planning/pipeline-build.md, Pipelines), its columns lined up. */
export function pipelineText(p: Pipeline): string {
  const width = (key: 'pipe' | 'appliesTo' | 'starts') => Math.max(0, ...p.pipes.filter((s) => s.pipe !== SIGN_OFF).map((s) => s[key].length + 1))
  const [wp, wa, ws] = [width('pipe'), width('appliesTo'), width('starts')]
  const step = (s: PipelineStep) =>
    s.pipe === SIGN_OFF
      ? `  - { pipe: ${SIGN_OFF} }`
      : `  - { pipe: ${(s.pipe + ',').padEnd(wp)} appliesTo: ${(s.appliesTo + ',').padEnd(wa)} starts: ${(s.starts + ',').padEnd(ws)} approves: ${s.approves} }`
  const copied = p.copiedFrom ? [`copiedFrom: { library: ${p.copiedFrom.library}, version: ${p.copiedFrom.version} }`] : []
  return ['---', `name: ${yamlString(p.name)}`, ...(p.default ? ['default: true'] : []), ...copied, 'pipes:', ...p.pipes.map(step), '---', ''].join('\n')
}

/** What changed, one line each, for the commit's body. */
function changeLines(before: Pipeline, after: Pipeline, names: Map<string, string>): string[] {
  const name = (id: string) => names.get(id) ?? id
  const out: string[] = []
  if (before.name !== after.name) out.push(`Renamed from ${before.name} to ${after.name}.`)
  const was = new Map(before.pipes.map((s) => [s.pipe, s]))
  const now = new Map(after.pipes.map((s) => [s.pipe, s]))
  for (const s of after.pipes) if (!was.has(s.pipe)) out.push(`Added ${name(s.pipe)} (${s.appliesTo}, starts ${s.starts}, approved by ${s.approves === 'you' ? 'you' : 'itself'}).`)
  for (const s of before.pipes) if (!now.has(s.pipe)) out.push(`Took ${name(s.pipe)} off.`)
  for (const s of after.pipes) {
    const old = was.get(s.pipe)
    if (!old || s.pipe === SIGN_OFF) continue
    for (const key of ['appliesTo', 'starts', 'approves'] as const) if (old[key] !== s[key]) out.push(`${name(s.pipe)}: ${key === 'appliesTo' ? 'applies to' : key} ${old[key]} → ${s[key]}.`)
  }
  const order = (p: Pipeline) => p.pipes.map((s) => s.pipe).filter((id) => was.has(id) && now.has(id))
  if (order(before).join() !== order(after).join()) out.push(`Order: ${after.pipes.map((s) => name(s.pipe)).join(', ')}.`)
  return out
}

/** Uncommitted files in the project folder (where `complete` is checked out) among `paths`. */
async function dirtyFiles(dir: string, branch: string, paths: string[]) {
  const folder = (await checkedOutBranches(dir)).get(branch)
  if (!folder) return []
  return lines(await gitMaybe(folder, ['status', '--porcelain', '--', ...paths])).map((l) => l.slice(3))
}

const refuse = (message: string) => Object.assign(new Error(message), { status: 409 })

/**
 * One commit on `complete`: `build` works out the changes from the tip as it is then (so a
 * `complete` that moved meanwhile costs one more try), checked against `base`, the pipeline's
 * file as the page loaded it. Refused, naming them, when the project folder has uncommitted
 * changes to the same files.
 */
async function commitOnComplete(dir: string, id: string, base: string | null, build: (tip: string) => Promise<{ changes: FileChange[]; subject: string; body: string[] }>): Promise<string> {
  const branch = await completeBranch(dir)
  for (let attempt = 0; ; attempt++) {
    const tip = await revParse(dir, branch)
    if (!tip) throw new Error(`${branch} has no commits.`)
    if ((await blobOf(dir, tip, id)) !== base) throw refuse(`${id} changed on ${branch} since you opened it, so it wasn’t saved. Reload to see it as it is now; your edits stay on screen until you do.`)
    const { changes, subject, body } = await build(tip)
    const message = commitMessage(subject, { body: body.join('\n'), trailers: [`B-aide-Pipeline: ${id}`] })
    const commit = await commitTree(dir, tip, changes, message)
    if (!commit) throw refuse('Nothing to save: the pipeline is as it is on complete.')
    try {
      // Your library's advance merges into ~/.b-aide's own index, so it waits its turn there
      await (isLibrary(dir) ? withLibraryLock(() => advance(dir, branch, tip, commit)) : advance(dir, branch, tip, commit))
      emit({ type: 'project', project: dir })
      if (isLibrary(dir)) libraryChanged()
      return commit
    } catch (error) {
      if (error instanceof AdvanceError && error.reason === 'moved' && attempt === 0) continue
      if (error instanceof AdvanceError && error.reason === 'worktree') {
        const dirty = await dirtyFiles(dir, branch, changes.map((c) => c.path))
        throw refuse(
          dirty.length
            ? `Not saved: your project folder has uncommitted changes to ${dirty.map((f) => `\`${f}\``).join(', ')}, which this change writes. Commit or stash them there, then Save again.`
            : `Not saved: ${error.message}`,
        )
      }
      throw error
    }
  }
}

/** The project's pipelines at `rev`, read the way the catalog reads them. */
async function pipelinesAt(dir: string, rev: string): Promise<Pipeline[]> {
  const out: Pipeline[] = []
  for (const name of lines(await gitMaybe(dir, ['ls-tree', '--name-only', rev, `${pipelinesDir(dir)}/`]))) {
    if (!name.endsWith('.md')) continue
    const id = path.posix.basename(name, '.md')
    const text = await gitMaybe(dir, ['show', `${rev}:${name}`])
    const parsed = text === null ? null : parsePipeline(id, text).value
    if (parsed) out.push(parsed)
  }
  return out
}

/** Errors only, as one message naming each. */
const errorsText = (problems: Problem[]) =>
  problems
    .filter((p) => p.level === 'error')
    .map((p) => `- ${p.message}`)
    .join('\n')

export type SaveRequest = { id: string; base: string | null; name: string; pipes: PipelineStep[] }

/** Save: the pipeline's name and row, checked (chunk 1's checks; an error refuses it and names the pipe), then committed. */
export async function savePipeline(dir: string, req: SaveRequest): Promise<{ commit: string }> {
  if (!SLUG.test(req.id)) throw refuse(`\`${req.id}\` isn't a pipeline ID.`)
  if (!req.name.trim()) throw refuse('A pipeline needs a name.')
  const catalog = await readCatalog(dir)
  const before = catalog.pipelines.find((p) => p.id === req.id)
  if (!before) throw refuse(`There's no pipeline ${req.id} on ${catalog.completeBranch}.`)
  // Sign-off's settings are built in, whatever the page sent
  const pipes = req.pipes.map((s) => (s.pipe === SIGN_OFF ? { pipe: SIGN_OFF, appliesTo: 'root' as const, starts: 'automatically' as const, approves: 'you' as const } : { pipe: s.pipe, appliesTo: s.appliesTo, starts: s.starts, approves: s.approves }))
  const after: Pipeline = { id: req.id, name: req.name.trim(), default: before.default, pipes, copiedFrom: before.copiedFrom ?? null }
  const problems = [...checkPipeline(after, new Map(catalog.pipes.map((p) => [p.id, p]))), ...checkProject(catalog.pipelines.map((p) => (p.id === req.id ? after : p)))]
  if (problems.some((p) => p.level === 'error')) throw refuse(`Not saved:\n${errorsText(problems)}`)
  const names = new Map(catalog.pipes.map((p) => [p.id, p.name]))
  const commit = await commitOnComplete(dir, req.id, req.base, async () => {
    const body = changeLines(before, after, names)
    const onlyName = body.length === 1 && before.name !== after.name
    return { changes: [{ path: file(dir, req.id), content: pipelineText(after) }], subject: `Pipeline: ${onlyName ? 'rename' : 'change'} ${req.id}`, body }
  })
  return { commit }
}

/** Make default: this pipeline's file and the old default's, in one commit. */
export async function makeDefault(dir: string, id: string, base: string | null): Promise<{ commit: string }> {
  const commit = await commitOnComplete(dir, id, base, async (tip) => {
    const all = await pipelinesAt(dir, tip)
    const target = all.find((p) => p.id === id)
    if (!target) throw refuse(`There's no pipeline ${id}.`)
    const old = all.filter((p) => p.default && p.id !== id)
    const changes = [{ path: file(dir, id), content: pipelineText({ ...target, default: true }) }, ...old.map((p) => ({ path: file(dir, p.id), content: pipelineText({ ...p, default: false }) }))]
    return { changes, subject: `Pipeline: change ${id}`, body: [`Made the default${old.length ? ` (was ${old.map((p) => p.name).join(', ')})` : ''}.`] }
  })
  return { commit }
}

/**
 * Delete: the file goes. Deleting the default makes the first other pipeline, by name, the
 * default in the same commit (decided 2026-12-10); you can reassign it after. Roots that picked it
 * keep running: their snapshot is on their endeavor branch.
 */
export async function deletePipeline(dir: string, id: string, base: string | null): Promise<{ commit: string }> {
  const commit = await commitOnComplete(dir, id, base, async (tip) => {
    const all = await pipelinesAt(dir, tip)
    const target = all.find((p) => p.id === id)
    if (!target) throw refuse(`There's no pipeline ${id}.`)
    const changes: FileChange[] = [{ path: file(dir, id), content: null }]
    const body: string[] = []
    const next = target.default ? all.filter((p) => p.id !== id).sort(byNameOrder)[0] : undefined
    if (next) {
      changes.push({ path: file(dir, next.id), content: pipelineText({ ...next, default: true }) })
      body.push(`${next.name} is the default now.`)
    }
    return { changes, subject: `Pipeline: delete ${id}`, body }
  })
  return { commit }
}

/**
 * New pipeline (decided 2026-12-13): its ID from its name, a row holding only Sign-off, the
 * default when it's the first. One commit, `Pipeline: add <id>`.
 */
export async function createPipeline(dir: string, name: string): Promise<{ commit: string; id: string }> {
  const trimmed = name.trim()
  if (!trimmed) throw refuse('A pipeline needs a name.')
  const id = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (!SLUG.test(id)) throw refuse('Its name makes no ID: use some letters or digits.')
  const catalog = await readCatalog(dir)
  if (catalog.pipelines.some((p) => p.id === id)) throw refuse(`There's a pipeline \`${id}\` already. Choose another name.`)
  const pipeline: Pipeline = { id, name: trimmed, default: catalog.pipelines.length === 0, pipes: [{ pipe: SIGN_OFF, appliesTo: 'root', starts: 'automatically', approves: 'you' }] }
  const commit = await commitOnComplete(dir, id, null, async () => ({
    changes: [{ path: file(dir, id), content: pipelineText(pipeline) }],
    subject: `Pipeline: add ${id}`,
    body: [`Made ${trimmed}${pipeline.default ? ', the default' : ''}, with only Sign-off on it.`],
  }))
  return { commit, id }
}
