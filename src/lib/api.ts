import type { DraftEntry, EndeavorView, LayoutEntry, ProjectEndeavors, ProjectInspection, SetUpResult, Status, ApprovalView } from '../../shared/api-types'
import type { Settings } from '../../shared/settings'

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = (await res.json()) as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? `${method} ${url} failed (${res.status})`)
  return data
}

/** Client for the local API in `server/api.ts`. */
export const api = {
  status: () => request<Status>('GET', '/api/status'),
  login: () => request<{ started: boolean }>('POST', '/api/auth/login'),
  logout: () => request<Status>('POST', '/api/auth/logout'),
  setProject: (dir: string) => request<Status>('PUT', '/api/project', { dir }),
  /** Opens the OS folder dialog; `dir` is `null` if it was cancelled. Doesn't save the choice. */
  /** Reads what setting up a folder needs (read-only). `complete` defaults to the checked-out branch. */
  inspectProject: (dir: string, complete?: string) =>
    request<ProjectInspection>('GET', `/api/project/inspect?${new URLSearchParams({ dir, ...(complete ? { complete } : {}) })}`),
  /** Saved settings: only what differs from the defaults. */
  settings: () => request<Partial<Settings>>('GET', '/api/settings'),
  saveSettings: (settings: Partial<Settings>) => request<{ saved: boolean }>('PUT', '/api/settings', settings),
  /** Set up: git init if needed, then the `Instantiate B-aide` commit on the complete branch. */
  setUpProject: (dir: string, complete: string, setupCommand: string) => request<SetUpResult>('POST', '/api/project/setup', { dir, complete, setupCommand }),
  /** Commits an edited setup command to `b-aide/settings.json` on the complete branch; `''` goes back to the suggestion. */
  commitSetupCommand: (dir: string, complete: string, setupCommand: string) =>
    request<{ commit: string | null }>('POST', '/api/project/setup-command', { dir, complete, setupCommand }),
  /** A project's sidebar: layout, roots, this machine's drafts and its publish rules. */
  endeavors: (project: string) => request<ProjectEndeavors>('GET', `/api/endeavors?${new URLSearchParams({ project })}`),
  saveLayout: (project: string, layout: LayoutEntry[]) => request<{ saved: boolean }>('PUT', '/api/endeavors/layout', { project, layout }),
  saveDrafts: (project: string, drafts: DraftEntry[]) => request<{ saved: boolean }>('PUT', '/api/endeavors/drafts', { project, drafts }),
  /** Sends a draft's first message: creates the root and starts its Dialogue. */
  createRoot: (project: string, draft: DraftEntry, message: string) => request<{ id: string }>('POST', '/api/endeavors/create', { project, draft, message }),
  endeavor: (project: string, id: string) => request<EndeavorView>('GET', `/api/endeavor?${new URLSearchParams({ project, id })}`),
  /** The approval view of a run waiting for your Accept on this node, or `null`. */
  approval: (project: string, id: string) => request<ApprovalView | null>('GET', `/api/endeavor/approval?${new URLSearchParams({ project, id })}`),
  /** Your message in the node's Dialogue, or feedback on its waiting plan (queued while its session runs). */
  sendMessage: (project: string, id: string, text: string) => request<{ ok: boolean }>('POST', '/api/endeavor/message', { project, id, text }),
  startPipe: (project: string, id: string, pipe: string) => request<{ ok: boolean }>('POST', '/api/endeavor/start', { project, id, pipe }),
  accept: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/accept', { project, id }),
  retry: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/retry', { project, id }),
  /** A mechanical step: Continue at a confirm, Skip step on a failure, Abort at either. */
  answerStep: (project: string, id: string, answer: 'continue' | 'skip' | 'abort') => request<{ ok: boolean }>('POST', `/api/endeavor/${answer}`, { project, id }),
  override: (project: string, id: string, rule: string, text: string) => request<{ ok: boolean }>('POST', '/api/endeavor/override', { project, id, rule, text }),
  stop: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/stop', { project, id }),
  /** Plan build: starts the scoping session for the node's subtree (or revises its earlier plan). */
  planBuild: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/plan-build', { project, id }),
  /** Build plan: commits the waiting plan and queues its tasks. */
  buildPlan: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/build-plan', { project, id }),
  pickFolder: () => request<{ dir: string | null }>('POST', '/api/project/pick'),
}
