import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Plugin } from 'vite'
import type { Status } from '../shared/api-types'
import { authStatus, cliVersion, findClaudeCli, logout, startLogin } from './claude-cli'
import { hasEnvFile, isDirectory, readConfig, readSettings, setProjectDir, writeSettings } from './config'
import type { Settings } from '../shared/settings'
import { pickFolder } from './pick-folder'
import { inspectProject } from './project-inspect'
import { commitSetupCommand, setUpProject } from './setup-project'
import type { DraftEntry, LayoutEntry } from '../shared/api-types'
import { handleAgentRoute } from './agents/sessions'
import { handleRulesRoute } from './rules/api'
import { handlePipesRoute } from './pipes/api'
import { handleLibraryRoute } from './library/api'
import { libraryDir, ready as libraryReady } from './library/repo'
import { usageView } from './usage'
import { noteApiOrigin, readRateLimit } from './agents/launch'
import { markDone, nodeAccept, nodeMessage, nodeOverride, nodeSendBack, nodeRetry, nodeStart, nodeStep, nodeStop, startFirstPipe } from './pipeline/runner'
import { createRoot, endeavorView, projectEndeavors } from './endeavors/service'
import { approvalView } from './pipeline/approval-view'
import { readCatalog } from './pipeline/catalog'
import { createPipeline, deletePipeline, makeDefault, pipelinesView, savePipeline, type SaveRequest } from './pipeline/edit'
import { writeLayout } from './endeavors/store'
import { emit, streamEvents } from './events'
import { markInterruptedRuns, updateState } from './state'

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as T
}

/** Every project folder that still exists: the Settings page's projects, then any older ones it doesn't list. */
function knownProjects(legacy: string[]) {
  const fromSettings = readSettings().projects.filter((p) => p.path && isDirectory(p.path))
  const listed = new Set(fromSettings.map((p) => path.resolve(p.path)))
  return [
    ...fromSettings.map((p) => ({ dir: p.path, name: path.basename(p.path) })),
    ...legacy.filter((dir) => isDirectory(dir) && !listed.has(path.resolve(dir))).map((dir) => ({ dir, name: path.basename(dir) })),
  ]
}

async function status(): Promise<Status> {
  const bin = await findClaudeCli()
  const [version, auth] = bin ? await Promise.all([cliVersion(bin), authStatus(bin)]) : [null, null]
  const { projectDir, recentDirs = [], projects = [] } = readConfig()
  const project = projectDir
    ? { dir: projectDir, exists: isDirectory(projectDir), hasEnv: hasEnvFile(projectDir) }
    : null

  return {
    cli: { path: bin, version },
    auth,
    project,
    recentDirs: recentDirs.filter(isDirectory),
    projects: knownProjects(projects),
    ready: Boolean(auth?.loggedIn && project?.exists),
    library: libraryDir,
  }
}

/** Runs left going when B-aide last stopped become failed runs, the first time a project is read this launch. */
const opened = new Set<string>()
function project(dir: string | null | undefined): string {
  if (!dir || !isDirectory(dir)) throw Object.assign(new Error('Project folder not found'), { status: 400 })
  if (!opened.has(dir)) {
    opened.add(dir)
    markInterruptedRuns(dir)
  }
  return dir
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const route = `${req.method} ${url.pathname}`
  // Your library is a repo before anything reads it (made once per launch, then pulled)
  if (url.pathname.startsWith('/api/')) await libraryReady().catch((error: unknown) => console.error('Your library', error))
  noteApiOrigin(req.headers.host)

  if (await handleAgentRoute(req, res, url.pathname, () => readJson(req))) return
  if (await handleRulesRoute(route, url, () => readJson(req), (status, body) => send(res, status, body))) return
  if (await handlePipesRoute(route, url, () => readJson(req), (status, body) => send(res, status, body))) return
  if (await handleLibraryRoute(route, () => readJson(req), (status, body) => send(res, status, body))) return

  switch (route) {
    case 'GET /api/events':
      return streamEvents(res)

    case 'GET /api/endeavors':
      return send(res, 200, await projectEndeavors(project(url.searchParams.get('project'))))

    case 'PUT /api/endeavors/layout': {
      const body = await readJson<{ project?: string; layout?: LayoutEntry[] }>(req)
      const dir = project(body.project)
      await writeLayout(dir, body.layout ?? [])
      emit({ type: 'project', project: dir })
      return send(res, 200, { saved: true })
    }

    case 'PUT /api/endeavors/drafts': {
      const body = await readJson<{ project?: string; drafts?: DraftEntry[] }>(req)
      const dir = project(body.project)
      updateState(dir, (state) => void (state.drafts = (body.drafts ?? []).map(({ id, parent, title, pipeline }) => ({ id, parent, title, pipeline: pipeline ?? '' }))))
      return send(res, 200, { saved: true })
    }

    case 'POST /api/endeavors/create': {
      const body = await readJson<{ project?: string; draft?: DraftEntry; message?: string }>(req)
      const dir = project(body.project)
      if (!body.draft || !body.message?.trim()) return send(res, 400, { error: 'A draft and a message are needed.' })
      const id = await createRoot(dir, body.draft, body.message)
      // The root's first pipe starts on the message
      void startFirstPipe(dir, id, body.message).catch((error: unknown) => console.error('The first pipe failed to start', error))
      return send(res, 200, { id })
    }

    case 'GET /api/endeavor': {
      const view = await endeavorView(project(url.searchParams.get('project')), url.searchParams.get('id') ?? '')
      return view ? send(res, 200, view) : send(res, 404, { error: 'No endeavor with that ID.' })
    }

    case 'GET /api/endeavor/approval': {
      // The approval view of a run waiting for your Accept on this node, or null
      return send(res, 200, await approvalView(project(url.searchParams.get('project')), url.searchParams.get('id') ?? ''))
    }

    case 'POST /api/endeavor/message':
    case 'POST /api/endeavor/start':
    case 'POST /api/endeavor/accept':
    case 'POST /api/endeavor/retry':
    case 'POST /api/endeavor/stop':
    case 'POST /api/endeavor/continue':
    case 'POST /api/endeavor/skip':
    case 'POST /api/endeavor/abort':
    case 'POST /api/endeavor/override':
    case 'POST /api/endeavor/mark-done':
    case 'POST /api/endeavor/send-back': {
      const body = await readJson<{ project?: string; id?: string; text?: string; pipe?: string; rule?: string; nodes?: string[] }>(req)
      const dir = project(body.project)
      const id = body.id ?? ''
      const action = url.pathname.split('/').pop()
      // A node's card is one place: the run on a unit whose top it is, or the Start of a pipe there
      if (action === 'message') await nodeMessage(dir, id, body.text ?? '')
      else if (action === 'start') await nodeStart(dir, id, body.pipe ?? '')
      else if (action === 'accept') await nodeAccept(dir, id)
      else if (action === 'retry') await nodeRetry(dir, id)
      else if (action === 'continue' || action === 'skip' || action === 'abort') await nodeStep(dir, id, action)
      else if (action === 'override') await nodeOverride(dir, id, body.rule ?? '', body.text ?? '')
      else if (action === 'mark-done') await markDone(dir, id, body.pipe ?? '')
      else if (action === 'send-back') await nodeSendBack(dir, id, body.pipe ?? '', body.nodes ?? [], body.text ?? '')
      else await nodeStop(dir, id)
      return send(res, 200, { ok: true })
    }

    case 'GET /api/pipeline':
      // The project's pipelines, pipes and rules from complete's tip, parsed, with every Save check's result
      return send(res, 200, await readCatalog(project(url.searchParams.get('project'))))

    case 'GET /api/usage':
      send(res, 200, await usageView())
      return
    case 'GET /api/usage/limit':
      return send(res, 200, { limit: readRateLimit() })
    case 'GET /api/pipelines':
      return send(res, 200, await pipelinesView(project(url.searchParams.get('project'))))

    case 'POST /api/pipelines/save': {
      const body = await readJson<{ project?: string } & Partial<SaveRequest>>(req)
      const dir = project(body.project)
      return send(res, 200, await savePipeline(dir, { id: body.id ?? '', base: body.base ?? null, name: body.name ?? '', pipes: body.pipes ?? [] }))
    }

    case 'POST /api/pipelines/create': {
      const body = await readJson<{ project?: string; name?: string }>(req)
      return send(res, 200, await createPipeline(project(body.project), body.name ?? ''))
    }

    case 'POST /api/pipelines/default': {
      const body = await readJson<{ project?: string; id?: string; base?: string | null }>(req)
      return send(res, 200, await makeDefault(project(body.project), body.id ?? '', body.base ?? null))
    }

    case 'POST /api/pipelines/delete': {
      const body = await readJson<{ project?: string; id?: string; base?: string | null }>(req)
      return send(res, 200, await deletePipeline(project(body.project), body.id ?? '', body.base ?? null))
    }

    case 'GET /api/status':
      return send(res, 200, await status())

    case 'POST /api/auth/login': {
      const bin = await findClaudeCli()
      if (!bin) return send(res, 404, { error: 'Claude CLI not found' })
      startLogin(bin)
      return send(res, 202, { started: true })
    }

    case 'POST /api/auth/logout': {
      const bin = await findClaudeCli()
      if (!bin) return send(res, 404, { error: 'Claude CLI not found' })
      await logout(bin)
      return send(res, 200, await status())
    }

    case 'PUT /api/project': {
      const { dir } = await readJson<{ dir?: string }>(req)
      if (!dir || !isDirectory(dir)) return send(res, 400, { error: 'Folder not found' })
      setProjectDir(dir)
      return send(res, 200, await status())
    }

    case 'GET /api/project/inspect': {
      const dir = url.searchParams.get('dir')
      if (!dir || !isDirectory(dir)) return send(res, 400, { error: 'Folder not found' })
      return send(res, 200, await inspectProject(dir, url.searchParams.get('complete') ?? undefined))
    }

    case 'GET /api/settings':
      return send(res, 200, readConfig().settings ?? {})

    case 'PUT /api/settings': {
      writeSettings(await readJson<Partial<Settings>>(req))
      return send(res, 200, { saved: true })
    }

    case 'POST /api/project/setup': {
      const { dir, complete, setupCommand } = await readJson<{ dir?: string; complete?: string; setupCommand?: string }>(req)
      if (!dir || !isDirectory(dir)) return send(res, 400, { error: 'Folder not found' })
      const result = await setUpProject(dir, complete || undefined, setupCommand ?? '')
      setProjectDir(dir)
      return send(res, 200, { ...result, status: await status() })
    }

    case 'POST /api/project/setup-command': {
      const { dir, complete, setupCommand } = await readJson<{ dir?: string; complete?: string; setupCommand?: string }>(req)
      if (!dir || !isDirectory(dir) || !complete) return send(res, 400, { error: 'Folder or branch missing' })
      return send(res, 200, { commit: await commitSetupCommand(dir, complete, setupCommand ?? '') })
    }

    case 'POST /api/project/pick':
      return send(res, 200, { dir: await pickFolder(readConfig().projectDir) })

    default:
      return send(res, 404, { error: `No route for ${route}` })
  }
}

/**
 * B-aide's local API: Connect-style middleware that answers `/api/*` and passes everything else
 * on. The renderer can't run the Claude CLI or read the filesystem, so those live here. It runs
 * in the Electron main process: mounted on Vite in dev, on the static server in production.
 */
export function apiMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (!req.url?.startsWith('/api/')) return next()
  handle(req, res).catch((error: unknown) =>
    send(res, (error as { status?: number }).status ?? 500, { error: error instanceof Error ? error.message : String(error) }),
  )
}

/** Mounts `apiMiddleware` on the Vite dev and preview servers. */
export function localApi(): Plugin {
  return {
    name: 'b-aide-api',
    configureServer: (server) => void server.middlewares.use(apiMiddleware),
    configurePreviewServer: (server) => void server.middlewares.use(apiMiddleware),
  }
}
