import { Pipette } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Card, Frame, useHeaderBumpCtx } from '@ui'
import type { PipeList } from '../../../shared/api-types'
import { PipeIcon } from '../../components/pipe-icon'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'
import { useStatus } from '../../lib/status-context'
import { usePipesWhere, type PipesWhere } from './pipes-nav'

/** `/pipes`: the first project's pipes. */
export function PipesIndex() {
  const { status } = useStatus()
  if (!status) return null
  const first = status.projects[0]
  return first ? <Navigate to={`/pipes/project/${encodeURIComponent(first.name)}`} replace /> : <p className="p-4 text-text-muted">No project yet.</p>
}

/**
 * A project's pipes (`/pipes/project/:project`, chunk 11): each pipe's icon in its colour, its
 * name and kind (decided 2026-12-10: the rest is on its page). Sign-off is always there, built in.
 */
export function PipesPage() {
  const where = usePipesWhere()
  if (where === undefined) return null
  if (where === null) return <Navigate to="/pipes" replace />
  return <PipeListView key={where.project} where={where} />
}

function PipeListView({ where }: { where: PipesWhere }) {
  const headerBump = useHeaderBumpCtx(true)
  const [list, setList] = useState<PipeList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api
      .pipes(where.project)
      .then((next) => (setList(next), setError(null)))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [where.project])
  useEffect(load, [load])
  useAppEvents((event) => {
    if ((event.type === 'pipes' || event.type === 'project') && event.project === where.project) load()
    if (event.type === 'library' && where.library) load()
  })

  return (
    <Frame format="cornered-end" className={`gap-4 ${headerBump}`}>
      <h1 className="text-2xl font-semibold truncate">{where.label}</h1>
      {where.library && <p className="text-sm text-text-muted">Your own pipes, kept in your library to copy into projects. Each lists your rules; copying it into a project copies them too.</p>}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3">
        {error && <p className="text-error">{error}</p>}
        {list?.problem && <p className="text-text-muted">{list.problem}</p>}
        <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]">
          {list?.newChanges.map((c) => (
            <Link key={c.id} to={`${where.base}/new?change=${c.id}`}>
              <Card className="flex flex-row items-center gap-3 p-4 h-full border border-warning/50 hover:bg-hover-1">
                <Pipette className="h-5 w-5 text-warning" />
                <span className="font-medium truncate">{c.name}</span>
                <span className="ml-auto text-xs text-warning">New, unsaved</span>
              </Card>
            </Link>
          ))}
          {list?.pipes.map((p) => (
            <Link key={p.id} to={`${where.base}/${encodeURIComponent(p.id)}`}>
              <Card className="flex flex-row items-center gap-3 p-4 h-full border border-trim hover:bg-hover-1" style={p.color ? { borderColor: `${p.color}80` } : undefined}>
                <PipeIcon icon={p.icon} color={p.color} kind={p.kind} className="h-5 w-5" />
                <span className="font-medium truncate" title={p.id}>
                  {p.name}
                </span>
                <span className="ml-auto text-xs text-text-muted uppercase tracking-wider shrink-0">{p.kind === 'sign-off' ? 'built in' : p.kind}</span>
              </Card>
            </Link>
          ))}
        </div>
      </div>
    </Frame>
  )
}
