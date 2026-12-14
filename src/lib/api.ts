import type { DraftEntry, EndeavorView, LayoutEntry, ProjectEndeavors, ProjectInspection, SetUpResult, Status, ApprovalView, RuleList, RulePage, PipelinesView, PipeDeletion, PipeList, PipePage, UsageView, SubscriptionLimit, LibraryStatus, CopyChoices, CopyDirection, CopyPlan, CopyResult } from '../../shared/api-types'
import type { PipeDraft } from '../../shared/pipe-draft'
import type { PipelineStep } from '../../shared/pipeline'
import type { RuleDraft } from '../../shared/rule-draft'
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
  /** A project's sidebar: layout, roots, this machine's drafts and its pipelines. */
  endeavors: (project: string) => request<ProjectEndeavors>('GET', `/api/endeavors?${new URLSearchParams({ project })}`),
  saveLayout: (project: string, layout: LayoutEntry[]) => request<{ saved: boolean }>('PUT', '/api/endeavors/layout', { project, layout }),
  saveDrafts: (project: string, drafts: DraftEntry[]) => request<{ saved: boolean }>('PUT', '/api/endeavors/drafts', { project, drafts }),
  /** Sends a draft's first message: creates the root and starts its pipeline's first pipe. */
  createRoot: (project: string, draft: DraftEntry, message: string) => request<{ id: string }>('POST', '/api/endeavors/create', { project, draft, message }),
  endeavor: (project: string, id: string) => request<EndeavorView>('GET', `/api/endeavor?${new URLSearchParams({ project, id })}`),
  /** The approval view of a run waiting for your Accept on this node, or `null`. */
  approval: (project: string, id: string) => request<ApprovalView | null>('GET', `/api/endeavor/approval?${new URLSearchParams({ project, id })}`),
  /** Your message on the node's card: a reply, a Decline, or the Start of a pipe (queued while a run goes). */
  sendMessage: (project: string, id: string, text: string) => request<{ ok: boolean }>('POST', '/api/endeavor/message', { project, id, text }),
  startPipe: (project: string, id: string, pipe: string) => request<{ ok: boolean }>('POST', '/api/endeavor/start', { project, id, pipe }),
  accept: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/accept', { project, id }),
  retry: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/retry', { project, id }),
  /** A mechanical step: Continue at a confirm, Skip step on a failure, Abort at either. */
  answerStep: (project: string, id: string, answer: 'continue' | 'skip' | 'abort') => request<{ ok: boolean }>('POST', `/api/endeavor/${answer}`, { project, id }),
  override: (project: string, id: string, rule: string, text: string) => request<{ ok: boolean }>('POST', '/api/endeavor/override', { project, id, rule, text }),
  stop: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/endeavor/stop', { project, id }),
  markDone: (project: string, id: string, pipe: string) => request<{ ok: boolean }>('POST', '/api/endeavor/mark-done', { project, id, pipe }),
  sendBack: (project: string, id: string, pipe: string, nodes: string[], text: string) => request<{ ok: boolean }>('POST', '/api/endeavor/send-back', { project, id, pipe, nodes, text }),
  pickFolder: () => request<{ dir: string | null }>('POST', '/api/project/pick'),
  /** Change rule on an escalated card: opens (or joins) the legislator's change on it, with the case. */
  changeRule: (project: string, id: string, rule: string) => request<{ scope: string; id: string; rule: string }>('POST', '/api/endeavor/change-rule', { project, id, rule }),
  /** Accept (opens the legislator with it) or Dismiss a run's suggestion. */
  suggestion: (project: string, id: string, suggestion: string, action: 'accept' | 'dismiss') =>
    request<{ scope: string; id: string; rule: string | null }>('POST', '/api/endeavor/suggestion', { project, id, suggestion, action }),

  // Pipelines (chunk 10): `base` is the pipeline file's blob as the page loaded it
  pipelines: (project: string) => request<PipelinesView>('GET', `/api/pipelines?${new URLSearchParams({ project })}`),
  savePipeline: (project: string, opts: { id: string; base: string | null; name: string; pipes: PipelineStep[] }) => request<{ commit: string }>('POST', '/api/pipelines/save', { project, ...opts }),
  makeDefaultPipeline: (project: string, id: string, base: string | null) => request<{ commit: string }>('POST', '/api/pipelines/default', { project, id, base }),
  deletePipeline: (project: string, id: string, base: string | null) => request<{ commit: string }>('POST', '/api/pipelines/delete', { project, id, base }),
  createPipeline: (project: string, name: string) => request<{ commit: string; id: string }>('POST', '/api/pipelines/create', { project, name }),

  // Your library (chunk 12): `project` is always the project's folder, whichever way the copy goes
  library: () => request<LibraryStatus>('GET', '/api/library'),
  setLibraryRemote: (remote: string) => request<LibraryStatus>('POST', '/api/library/remote', { remote }),
  syncLibrary: () => request<LibraryStatus>('POST', '/api/library/sync'),
  copyPlan: (direction: CopyDirection, project: string, kind: 'pipeline' | 'pipe', id: string) => request<CopyPlan>('POST', '/api/library/plan', { direction, project, kind, id }),
  copy: (direction: CopyDirection, project: string, kind: 'pipeline' | 'pipe', id: string, choices: CopyChoices) => request<CopyResult>('POST', '/api/library/copy', { direction, project, kind, id, choices }),

  /** Settings > Agents' figures, from usage.jsonl (chunk 11). */
  usage: () => request<UsageView>('GET', '/api/usage'),
  /** The latest subscription usage reading a run saw, for Settings > Limits; `null` before any. */
  subscriptionLimit: () => request<{ limit: SubscriptionLimit | null }>('GET', '/api/usage/limit'),

  // Pipes (chunk 11)
  pipes: (project: string) => request<PipeList>('GET', `/api/pipes?${new URLSearchParams({ project })}`),
  pipe: (project: string, id: string | null, change: string | null) =>
    request<PipePage>('GET', `/api/pipes/pipe?${new URLSearchParams({ project, ...(id ? { id } : {}), ...(change ? { change } : {}) })}`),
  pipeDeletion: (project: string, id: string) => request<PipeDeletion>('GET', `/api/pipes/deletion?${new URLSearchParams({ project, id })}`),
  pipeMessage: (project: string, opts: { id?: string; pipe: string | null; form: PipeDraft; text: string }) => request<{ id: string }>('POST', '/api/pipes/message', { project, ...opts }),
  savePipe: (project: string, opts: { id?: string; pipe: string | null; form: PipeDraft }) => request<{ commit: string | null; pipe: string }>('POST', '/api/pipes/save', { project, ...opts }),
  cancelPipe: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/pipes/cancel', { project, id }),
  retryPipe: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/pipes/retry', { project, id }),
  stopPipe: (project: string, id: string) => request<{ ok: boolean }>('POST', '/api/pipes/stop', { project, id }),
  deletePipe: (project: string, pipe: string) => request<{ commit: string; unattached: string[] }>('POST', '/api/pipes/delete', { project, pipe }),
  /** Change <pipe> pipe on an escalated card: opens (or joins) the plumber's change on the run's pipe, with the case. */
  changePipe: (project: string, id: string) => request<{ id: string; pipe: string }>('POST', '/api/endeavor/change-pipe', { project, id }),
  acceptPipeSuggestion: (project: string, id: string, suggestion: string) => request<{ id: string; pipe: string }>('POST', '/api/endeavor/pipe-suggestion', { project, id, suggestion }),

  // Rules (chunk 9): `scope` is a project's folder, or `user`
  rules: (scope: string) => request<RuleList>('GET', `/api/rules?${new URLSearchParams({ scope })}`),
  rule: (scope: string, name: string | null, change: string | null) =>
    request<RulePage>('GET', `/api/rules/rule?${new URLSearchParams({ scope, ...(name ? { name } : {}), ...(change ? { change } : {}) })}`),
  /** Your message to the legislator, with the form as it is; opens the change when there's none. */
  ruleMessage: (scope: string, opts: { id?: string; rule: string | null; form: RuleDraft; text: string }) => request<{ id: string }>('POST', '/api/rules/message', { scope, ...opts }),
  saveRule: (scope: string, opts: { id?: string; rule: string | null; form: RuleDraft }) => request<{ commit: string | null }>('POST', '/api/rules/save', { scope, ...opts }),
  cancelRule: (scope: string, id: string) => request<{ ok: boolean }>('POST', '/api/rules/cancel', { scope, id }),
  retryRule: (scope: string, id: string) => request<{ ok: boolean }>('POST', '/api/rules/retry', { scope, id }),
  stopRule: (scope: string, id: string) => request<{ ok: boolean }>('POST', '/api/rules/stop', { scope, id }),
  deleteRule: (scope: string, opts: { id?: string; rule: string; deleting: boolean }) => request<{ id: string }>('POST', '/api/rules/delete', { scope, ...opts }),
}
