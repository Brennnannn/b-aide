import type { NodeStrip, RootPill, Segment, SegmentState } from '../../../shared/api-types'
import { PROGRESS_COLORS, type Progress } from '../status-pill'

/**
 * A node's pipeline strip, shown plainly: one small square per pipe, then the label. Chunk 4 of
 * planning/pipeline-build.md designs the real strip; this only makes the API's state visible.
 */

const LOOK: Record<SegmentState, { style: React.CSSProperties; className?: string; word: string }> = {
  approved: { style: { background: PROGRESS_COLORS.complete, borderColor: PROGRESS_COLORS.complete }, word: 'approved' },
  running: { style: { background: PROGRESS_COLORS.working, borderColor: PROGRESS_COLORS.working }, className: 'animate-pulse', word: 'running' },
  waiting: { style: { borderColor: PROGRESS_COLORS['needs-work'], boxShadow: `0 0 0 2px ${PROGRESS_COLORS['needs-work']}55` }, word: 'waiting on you' },
  stale: {
    style: { borderColor: 'var(--color-text-muted)', background: 'repeating-linear-gradient(45deg, var(--color-text-muted) 0 2px, transparent 2px 4px)' },
    word: 'stale',
  },
  paused: { style: { borderColor: 'var(--color-text-muted)', borderStyle: 'dashed' }, word: 'paused on a concern' },
  failed: { style: { background: PROGRESS_COLORS['needs-work'], borderColor: PROGRESS_COLORS['needs-work'] }, word: 'failed' },
  empty: { style: { borderColor: 'var(--color-trim)' }, word: 'not reached' },
}

const describe = (segment: Segment, names: Record<string, string>) => {
  const name = names[segment.pipe] ?? segment.pipe
  const what = segment.state === 'waiting' && segment.waitingFor ? `waiting on your ${segment.waitingFor === 'start' ? 'Start' : segment.waitingFor === 'accept' ? 'Accept' : segment.waitingFor}` : LOOK[segment.state].word
  return `${name}: ${what}${segment.stale && segment.state !== 'stale' ? ' (its approval is stale)' : ''}${segment.unit ? ` · ${segment.unit}` : ''}`
}

export function PipelineStrip({ strip, names = {}, problem }: { strip: NodeStrip | null; names?: Record<string, string>; problem?: string }) {
  if (!strip) return <span className="text-xs text-text-muted" title={problem}>No pipeline</span>
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex items-center gap-0.5" aria-label="Pipeline">
        {strip.segments.map((segment) => (
          <span key={segment.pipe} title={describe(segment, names)} className={`inline-block h-3 w-3 rounded-[3px] border ${LOOK[segment.state].className ?? ''}`} style={LOOK[segment.state].style} />
        ))}
      </span>
      {strip.label && <span className="text-sm text-text-muted whitespace-nowrap">{strip.label}</span>}
    </span>
  )
}

/** A strip's progress, for the card's outline: working while a run goes, complete once every pipe is approved. */
export function stripProgress(strip: NodeStrip | null): Progress {
  if (!strip) return 'needs-work'
  if (strip.segments.some((s) => s.state === 'running')) return 'working'
  return strip.segments.length > 0 && strip.segments.every((s) => s.state === 'approved') ? 'complete' : 'needs-work'
}

/** Every node's progress with its children counted: a node is complete only once it and everything under it is. */
export function rollUpStrips(nodes: { id: string; parentId: string | null; strip: NodeStrip | null }[]) {
  const children = new Map<string, string[]>()
  for (const node of nodes) if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id])
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const progress = new Map<string, Progress>()
  const visit = (id: string): Progress => {
    const known = progress.get(id)
    if (known) return known
    const own = stripProgress(byId.get(id)!.strip)
    const kids = (children.get(id) ?? []).map(visit)
    const result = own === 'working' ? 'working' : kids.every((k) => k === 'complete') ? own : 'needs-work'
    progress.set(id, result)
    return result
  }
  for (const node of nodes) visit(node.id)
  return progress
}

/** A root's pill as plain text, coloured by whether something waits on you. */
export function pillColor(pill: RootPill | null, acting: boolean) {
  if (pill?.waiting.length) return PROGRESS_COLORS['needs-work']
  if (acting) return PROGRESS_COLORS.working
  if (pill?.label === 'Shipped' || pill?.label === 'Signed off') return PROGRESS_COLORS.complete
  return 'var(--color-text-muted)'
}
