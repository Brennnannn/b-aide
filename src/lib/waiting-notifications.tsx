import { useEffect, useRef } from 'react'
import type { ProjectRef, WaitingItem } from '../../shared/api-types'
import { waitingWords } from '../../shared/node-state'
import { useNotifications } from '../components/notifications/notifications'
import { useProjectEndeavors } from '../pages/endeavors/project-store'
import { endeavorPath } from './endeavor-path'
import { useStatus } from './status-context'

/**
 * Notifies when something new waits on you (planning/conceptual/pipeline.md, The root's pill):
 * a run's question, an offer waiting for your Accept, a Start asked for, a failed run's Retry.
 * Each root's pill lists what waits in it; whatever wasn't there at the last look is new. What
 * already waits when the app opens doesn't notify (the sidebar's pills show it), and a node whose
 * waits have all cleared leaves the tray.
 */
export function WaitingNotifications() {
  const { status } = useStatus()
  return (
    <>
      {status?.ready && status.projects.map((project) => <ProjectWatcher key={project.dir} project={project} />)}
    </>
  )
}

const keyOf = (root: string, wait: WaitingItem) => `${root} ${wait.pipe} ${wait.unit} ${wait.for}`

function ProjectWatcher({ project }: { project: ProjectRef }) {
  const { data } = useProjectEndeavors(project.dir)
  const { notify, dismiss } = useNotifications()
  // What waited at the last look, by key, with the node it's on; null before the first
  const seen = useRef<Map<string, string> | null>(null)

  useEffect(() => {
    if (!data) return
    const now = new Map<string, { wait: WaitingItem; names: Record<string, string> }>()
    for (const root of data.roots) for (const wait of root.pill?.waiting ?? []) now.set(keyOf(root.id, wait), { wait, names: root.pipeNames })
    const before = seen.current
    if (before) {
      for (const [key, { wait, names }] of now) {
        if (before.has(key)) continue
        notify({
          id: wait.node,
          title: wait.title,
          waitingFor: wait.for,
          summary: waitingWords(names[wait.pipe] ?? wait.pipe, wait.for),
          breadcrumb: [project.name, ...wait.path],
          link: endeavorPath(project, wait.node),
        })
      }
      const waitingNodes = new Set([...now.values()].map((n) => n.wait.node))
      for (const node of new Set(before.values())) if (!waitingNodes.has(node)) dismiss(node)
    }
    seen.current = new Map([...now].map(([key, { wait }]) => [key, wait.node]))
  }, [data, notify, dismiss, project])

  return null
}
