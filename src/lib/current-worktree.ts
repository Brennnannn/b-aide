import { useLocation } from 'react-router-dom'
import type { Worktree } from '../components/terminal/terminal-store'
import { useStatus } from './status-context'
import { sampleRoot } from '../pages/endeavors/sample-endeavor'

/**
 * Where a terminal opened now should run: the open endeavor's worktree (its root's, under
 * `~/.b-aide/wt/<root>`, with that worktree's port), or the first project's folder anywhere
 * else. TEMPORARY: the root's title comes from the sample tree, and the port is made up; the
 * API will name the worktree and port. A task's worktree isn't offered yet (see ui-todo).
 */
export function useCurrentWorktree(): Worktree {
  const { pathname } = useLocation()
  const { status } = useStatus()
  const match = pathname.match(/^\/endeavors\/([^/]+)\/([^/]+)/)
  if (match) {
    const root = decodeURIComponent(match[2]!).split('.')[0]!
    const title = sampleRoot(root)?.title ?? root
    return { key: root, label: `${title} · endeavor`, path: `~\\.b-aide\\wt\\${root}`, port: 5180 + (root.length % 10) }
  }
  const project = status?.projects[0]
  return { key: 'project', label: project?.name ?? 'Project', path: project?.dir ?? '~' }
}
