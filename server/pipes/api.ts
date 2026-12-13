import path from 'node:path'
import type { PipeList, PipePage, PipeDeletion } from '../../shared/api-types'
import type { PipeDraft } from '../../shared/pipe-draft'
import { unitTop } from '../../shared/node-state'
import { isDirectory } from '../config'
import { readCatalog } from '../pipeline/catalog'
import { libraryLink } from '../library/copy'
import { isLibrary } from '../library/repo'
import { readState } from '../state'
import { acceptPipeSuggestion, changeFromEscalation, changeOn, changeView, openChange, retryChange, sendMessage, stopChange } from './plumber'
import { cancelPipeChange, deletePipe, savePipeChange } from './save'
import { deletionBlockers, listPipes, pipeInEffect, rulesLeftUnattached, tickableRules } from './store'

/**
 * The Pipes tab's routes (planning/pipeline-build.md, chunk 11): `/api/pipes…` for a project,
 * plus the card's Change <pipe> pipe and Accept on a pipe suggestion.
 */

function projectOf(value: string | null | undefined): string {
  if (value && isDirectory(value)) return value
  throw Object.assign(new Error('No such project.'), { status: 400 })
}

async function pipePage(dir: string, id: string | null, changeId: string | null): Promise<PipePage> {
  const change = changeId ? await changeView(dir, changeId) : id && changeOn(dir, id) ? await changeView(dir, changeOn(dir, id)!.id) : null
  const pipe = id ?? change?.pipe ?? null
  const [inEffect, rules, catalog] = await Promise.all([pipe ? pipeInEffect(dir, pipe) : null, tickableRules(dir), readCatalog(dir)])
  return {
    project: dir,
    id: pipe,
    inEffect: inEffect?.draft ?? null,
    hasFile: Boolean(inEffect?.hasFile),
    change,
    projectRules: rules.project,
    yourRules: rules.yours,
    pipelines: pipe ? catalog.pipelines.filter((p) => p.pipes.some((s) => s.pipe === pipe)).map((p) => p.name) : [],
    problems: inEffect?.problems ?? [],
    link: pipe ? await libraryLink(dir, 'pipe', pipe, catalog.pipes.find((p) => p.id === pipe)?.copiedFrom) : null,
    library: isLibrary(dir),
  }
}

type Body = { project?: string; id?: string; pipe?: string | null; kind?: 'agent' | 'mechanical'; form?: PipeDraft; text?: string; suggestion?: string }

/** Answers a pipes route; `false` when the path isn't one. */
export async function handlePipesRoute(route: string, url: URL, readBody: () => Promise<Body>, send: (status: number, body: unknown) => void): Promise<boolean> {
  switch (route) {
    case 'GET /api/pipes': {
      const dir = projectOf(url.searchParams.get('project'))
      const { pipes, problem } = await listPipes(dir)
      const newChanges = Object.values(readState(dir).pipeChanges)
        .filter((c) => c.pipe === null)
        .map((c) => ({ id: c.id, name: c.unnamed?.name || c.folder || 'New pipe' }))
      const list: PipeList = { project: dir, label: isLibrary(dir) ? 'Your library' : path.basename(dir), pipes, newChanges, ...(problem ? { problem } : {}) }
      send(200, list)
      return true
    }
    case 'GET /api/pipes/pipe': {
      const dir = projectOf(url.searchParams.get('project'))
      send(200, await pipePage(dir, url.searchParams.get('id'), url.searchParams.get('change')))
      return true
    }
    case 'GET /api/pipes/deletion': {
      const dir = projectOf(url.searchParams.get('project'))
      const id = url.searchParams.get('id') ?? ''
      const [catalog, unattached, refusedBy] = await Promise.all([readCatalog(dir), rulesLeftUnattached(dir, id), deletionBlockers(dir, id)])
      const deletion: PipeDeletion = { unattached, mine: catalog.attachments[id] ?? [], refusedBy }
      send(200, deletion)
      return true
    }
    case 'POST /api/pipes/message': {
      const body = await readBody()
      const dir = projectOf(body.project)
      if (!body.form) throw Object.assign(new Error('The form is needed.'), { status: 400 })
      send(200, { id: await sendMessage(dir, { ...(body.id ? { change: body.id } : {}), pipe: body.pipe ?? null, kind: body.kind ?? (body.form.kind === 'mechanical' ? 'mechanical' : 'agent'), form: body.form, text: body.text ?? '' }) })
      return true
    }
    case 'POST /api/pipes/save': {
      // Saving your own edits with no message to the plumber opens the change first
      const body = await readBody()
      const dir = projectOf(body.project)
      const id = body.id || (await openChange(dir, body.pipe ?? null, { kind: body.form?.kind === 'mechanical' ? 'mechanical' : 'agent' })).id
      try {
        send(200, await savePipeChange(dir, id, body.form))
      } catch (error) {
        // A change opened only for this Save goes again when it's refused, so it doesn't linger
        if (!body.id) await cancelPipeChange(dir, id)
        throw error
      }
      return true
    }
    case 'POST /api/pipes/cancel': {
      const body = await readBody()
      await cancelPipeChange(projectOf(body.project), body.id ?? '')
      send(200, { ok: true })
      return true
    }
    case 'POST /api/pipes/retry': {
      const body = await readBody()
      await retryChange(projectOf(body.project), body.id ?? '')
      send(200, { ok: true })
      return true
    }
    case 'POST /api/pipes/stop': {
      const body = await readBody()
      stopChange(projectOf(body.project), body.id ?? '')
      send(200, { ok: true })
      return true
    }
    case 'POST /api/pipes/delete': {
      const body = await readBody()
      send(200, await deletePipe(projectOf(body.project), body.pipe ?? ''))
      return true
    }
    case 'POST /api/endeavor/change-pipe': {
      // Change <pipe> pipe from an escalation on the card
      const body = await readBody()
      const dir = projectOf(body.project)
      const run = Object.values(readState(dir).pipeRuns).find((r) => r.escalated?.length && unitTop(r.unit) === body.id)
      if (!run) throw new Error('No run has escalated on this node.')
      send(200, await changeFromEscalation(dir, body.id ?? '', run.pipe, run.unit))
      return true
    }
    case 'POST /api/endeavor/pipe-suggestion': {
      const body = await readBody()
      send(200, await acceptPipeSuggestion(projectOf(body.project), body.id ?? '', body.suggestion ?? ''))
      return true
    }
  }
  return false
}
