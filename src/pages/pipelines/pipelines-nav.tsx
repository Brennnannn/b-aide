import { Folder } from 'lucide-react'
import { navLink } from '@ui'
import { InnerNav } from '../../components/nav/inner-nav'
import { useStatus } from '../../lib/status-context'

/**
 * The Pipelines section (`/pipelines`, planning/pipeline-build.md, chunk 10): one entry per
 * project. A pipeline joins a project when an endeavor picks it from your library (chunk 12), so
 * there's no Create New here.
 */
export function PipelinesNav() {
  const { status } = useStatus()
  const navItems = (status?.projects ?? []).map((p) => navLink({ link: `/pipelines/project/${encodeURIComponent(p.name)}`, label: p.name, icon: <Folder /> }))
  return <InnerNav name="Pipelines" navItems={navItems} />
}
