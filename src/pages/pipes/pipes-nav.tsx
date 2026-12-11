import { Folder, Plus } from 'lucide-react'
import { useMatch, useNavigate } from 'react-router-dom'
import { Button, navLink } from '@ui'
import { InnerNav } from '../../components/nav/inner-nav'
import { useStatus } from '../../lib/status-context'

/**
 * Where pipes are listed (planning/pipeline-build.md, chunk 11): one entry per project,
 * `/pipes/project/<name>`. There's no User page: your library is chunk 12.
 */
export type PipesWhere = { project: string; label: string; base: string }

/** The project the URL names. `undefined` while loading, `null` if unknown. */
export function usePipesWhere(): PipesWhere | null | undefined {
  const { status } = useStatus()
  const project = useMatch('/pipes/project/:project/*')?.params.project
  if (!status) return undefined
  const known = status.projects.find((p) => p.name === project)
  return known ? { project: known.dir, label: known.name, base: `/pipes/project/${encodeURIComponent(known.name)}` } : null
}

/** The Pipes section (`/pipes`): a project per entry, and New pipe for where you are. */
export function PipesNav() {
  const { status } = useStatus()
  const where = usePipesWhere()
  const navigate = useNavigate()
  const navItems = (status?.projects ?? []).map((p) => navLink({ link: `/pipes/project/${encodeURIComponent(p.name)}`, label: p.name, icon: <Folder /> }))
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
