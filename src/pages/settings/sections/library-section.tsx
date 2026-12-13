import { useCallback, useEffect, useState } from 'react'
import { Library, RefreshCw } from 'lucide-react'
import { Button } from '@ui'
import type { LibraryStatus } from '../../../../shared/api-types'
import { api } from '../../../lib/api'
import { useAppEvents } from '../../../lib/app-events'
import type { SettingsSection } from '../settings-section'
import { Group, Hint } from './shared'

/**
 * Your library (planning/pipeline-build.md, chunk 12): `~/.b-aide/` as a git repo of your rules,
 * pipes, pipelines and attachments. With a remote set, B-aide pulls when it starts (fast-forward
 * only), and Sync pulls then pushes; when both sides changed it says so and merges nothing.
 */
export function LibrarySection() {
  const [status, setStatus] = useState<LibraryStatus | null>(null)
  const [remote, setRemote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api
      .library()
      .then((next) => {
        setStatus(next)
        setRemote((r) => (r ? r : (next.remote ?? '')))
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])
  useEffect(load, [load])
  useAppEvents((event) => event.type === 'library' && load())

  const act = async (what: string, run: () => Promise<LibraryStatus>) => {
    setBusy(what)
    setError(null)
    try {
      const next = await run()
      setStatus(next)
      setRemote(next.remote ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const counts = status?.remote && status.ahead !== null ? `${status.ahead} to push, ${status.behind} to take in (as of the last fetch)` : null
  return (
    <div className="flex flex-col gap-4">
      <Group label="Where it is">
        <code className="text-sm px-2 py-1 rounded-md border border-trim bg-surface self-start">{status?.dir ?? '~/.b-aide/'}</code>
        <Hint>A git repo of your rules, pipes, pipelines and the rules you’ve ticked on projects’ pipes. The rest of the folder is this machine’s and isn’t tracked.{status?.head ? ` Last commit: ${status.head}.` : ''}</Hint>
      </Group>
      <Group label="Remote">
        <div className="flex flex-row gap-2">
          <input value={remote} onChange={(e) => setRemote(e.target.value)} placeholder="git@github.com:you/b-aide-library.git" className="flex-1 min-w-0 px-3 py-2 border border-trim rounded-lg bg-background text-text text-sm focus:outline-none focus:ring-1 focus:ring-primary" />
          <Button onClick={() => void act('remote', () => api.setLibraryRemote(remote))} disabled={Boolean(busy) || remote.trim() === (status?.remote ?? '')}>
            {busy === 'remote' ? 'Saving…' : !remote.trim() && status?.remote ? 'Remove remote' : 'Set remote'}
          </Button>
        </div>
        <Hint>Optional. With one set, B-aide takes in its changes when it starts, so your library follows you between machines.</Hint>
      </Group>
      <Group label="Sync">
        <div className="flex flex-row items-center gap-3">
          <Button onClick={() => void act('sync', api.syncLibrary)} disabled={Boolean(busy) || !status?.remote} className="gap-2 self-start" title={status?.remote ? undefined : 'Set a remote first'}>
            <RefreshCw className={`h-4 w-4 ${busy === 'sync' ? 'animate-spin' : ''}`} />
            {busy === 'sync' ? 'Syncing…' : 'Sync'}
          </Button>
          {counts && <span className="text-xs text-text-muted">{counts}</span>}
        </div>
        {status?.last && <Hint tone={status.last.ok ? undefined : 'error'}>{status.last.message}</Hint>}
        {error && <Hint tone="error">{error}</Hint>}
      </Group>
    </div>
  )
}

export const librarySection: SettingsSection = {
  id: 'library',
  label: 'Your library',
  icon: Library,
  description: 'Your rules, pipes and pipelines, kept to copy into projects; a remote to sync them.',
  Component: LibrarySection,
}
