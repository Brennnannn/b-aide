import type { ProjectInspection, Status } from '../../shared/api-types'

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
  pickFolder: () => request<{ dir: string | null }>('POST', '/api/project/pick'),
}
