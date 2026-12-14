import { useLocation } from 'react-router-dom'
import type { Worktree } from '../components/terminal/terminal-store'
import { useStatus } from './status-context'
import { findRoot } from '../pages/endeavors/project-store'

/**
 * Where a terminal opened now should run: the open endeavor's worktree (its root's, under
 * `~/.b-aide/wt/<project key>/<root>`, with that worktree's port), or the first project's folder anywhere
 * else. A consolidated unit's own worktree isn't offered yet (see ui-todo).
 */
export function useCurrentWorktree(): Worktree {
  const { pathname } = useLocation()
  const { status } = useStatus()
  const match = pathname.match(/^\/endeavors\/([^/]+)\/([^/]+)/)
  const routeProject = status?.projects.find((p) => p.name === (match ? decodeURIComponent(match[1]!) : ''))
  if (match && routeProject) {
    const root = decodeURIComponent(match[2]!).split('.')[0]!
    const summary = findRoot(routeProject.dir, root)
    if (summary?.worktree) return { key: summary.worktree.path, label: `${summary.title} · endeavor`, path: summary.worktree.path, port: summary.worktree.port }
  }
  const project = status?.projects[0]
  return { key: 'project', label: project?.name ?? 'Project', path: project?.dir ?? '~' }
}
