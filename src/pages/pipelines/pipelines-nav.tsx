import { Folder, Library, Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { useMatch, useNavigate } from 'react-router-dom'
import { Button, navLink } from '@ui'
import { InnerNav } from '../../components/nav/inner-nav'
import { api } from '../../lib/api'
import { useStatus } from '../../lib/status-context'

/**
 * Where pipelines are (planning/pipeline-build.md, chunks 10 and 12): one entry per project and
 * **Yours**, your library (`/pipelines/user`), as Rules has User. `dir` is the library's folder on
 * Yours, so both pages work the same way.
 */
export type PipelinesWhere = { dir: string; label: string; base: string; library: boolean; pipesBase: string }

/** The project the URL names, or your library. `undefined` while loading, `null` if unknown. */
export function usePipelinesWhere(): PipelinesWhere | null | undefined {
  const { status } = useStatus()
  const project = useMatch('/pipelines/project/:project/*')?.params.project
  const user = useMatch('/pipelines/user/*')
  if (!status) return undefined
  if (user) return { dir: status.library, label: 'Your library', base: '/pipelines/user', library: true, pipesBase: '/pipes/user' }
  const known = status.projects.find((p) => p.name === project)
  return known ? { dir: known.dir, label: known.name, base: `/pipelines/project/${encodeURIComponent(known.name)}`, library: false, pipesBase: `/pipes/project/${encodeURIComponent(known.name)}` } : null
}

/** The Pipelines section (`/pipelines`): a project per entry, then Yours, and New pipeline for where you are. */
export function PipelinesNav() {
  const { status } = useStatus()
  const where = usePipelinesWhere()
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const navItems = [
    ...(status?.projects ?? []).map((p) => navLink({ link: `/pipelines/project/${encodeURIComponent(p.name)}`, label: p.name, icon: <Folder /> })),
    navLink({ link: '/pipelines/user', label: 'Yours', icon: <Library /> }),
  ]
  const create = async () => {
    if (!where) return
    setBusy(true)
    setError(null)
    try {
      const { id } = await api.createPipeline(where.dir, name)
      dialog.current?.close()
      setName('')
      navigate(`${where.base}/${encodeURIComponent(id)}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <InnerNav
        name="Pipelines"
        navItems={navItems}
        sideActions={
          where
            ? [
                <Button key="new" scheme="primary" onClick={() => (setError(null), dialog.current?.showModal())} className="w-full justify-center gap-2">
                  <Plus className="h-4 w-4" />
                  New pipeline
                </Button>,
              ]
            : []
        }
      />
      <dialog ref={dialog} className="m-auto w-[26rem] max-w-[90vw] rounded-xl border border-trim bg-surface p-5 text-text backdrop:bg-black/40">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <h2 className="text-lg font-semibold">New pipeline in {where?.label}</h2>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-text-muted">Name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Hotfix" className="rounded-lg border border-trim bg-background px-3 py-2 text-text focus:border-primary focus:outline-none" />
          </label>
          <p className="text-xs text-text-muted">It starts with only Sign-off on its row; add pipes on its page. Saved at once as one commit.</p>
          {error && <p className="text-sm text-error whitespace-pre-wrap">{error}</p>}
          <div className="flex flex-row justify-end gap-2">
            <Button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button scheme="primary" type="submit" disabled={busy || !name.trim()}>
              {busy ? 'Making it…' : 'Make pipeline'}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  )
}
