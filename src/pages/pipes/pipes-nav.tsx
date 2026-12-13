import { Folder, Library, Plus } from 'lucide-react'
import { useMatch, useNavigate } from 'react-router-dom'
import { Button, navLink } from '@ui'
import { InnerNav } from '../../components/nav/inner-nav'
import { useStatus } from '../../lib/status-context'

/**
 * Where pipes are listed (planning/pipeline-build.md, chunks 11 and 12): one entry per project,
 * `/pipes/project/<name>`, and **Yours**, your library, `/pipes/user`, as Rules has User. Both
 * pages work the same way; `project` is the library's folder on Yours.
 */
export type PipesWhere = { project: string; label: string; base: string; library: boolean }

/** The project the URL names, or your library. `undefined` while loading, `null` if unknown. */
export function usePipesWhere(): PipesWhere | null | undefined {
  const { status } = useStatus()
  const project = useMatch('/pipes/project/:project/*')?.params.project
  const user = useMatch('/pipes/user/*')
  if (!status) return undefined
  if (user) return { project: status.library, label: 'Your library', base: '/pipes/user', library: true }
  const known = status.projects.find((p) => p.name === project)
  return known ? { project: known.dir, label: known.name, base: `/pipes/project/${encodeURIComponent(known.name)}`, library: false } : null
}

/** The Pipes section (`/pipes`): a project per entry, and New pipe for where you are. */
export function PipesNav() {
  const { status } = useStatus()
  const where = usePipesWhere()
  const navigate = useNavigate()
  const navItems = [
    ...(status?.projects ?? []).map((p) => navLink({ link: `/pipes/project/${encodeURIComponent(p.name)}`, label: p.name, icon: <Folder /> })),
    navLink({ link: '/pipes/user', label: 'Yours', icon: <Library /> }),
  ]
  return (
    <InnerNav
      name="Pipes"
      navItems={navItems}
      sideActions={
        where
          ? [
              <Button key="new" scheme="primary" onClick={() => navigate(`${where.base}/new`)} className="w-full justify-center gap-2">
                <Plus className="h-4 w-4" />
                New pipe
              </Button>,
            ]
          : []
      }
    />
  )
}
