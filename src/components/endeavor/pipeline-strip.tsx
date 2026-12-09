import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import type { NodeStrip, RootPill, Segment, SegmentState } from '../../../shared/api-types'
import { waitingWords } from '../../../shared/node-state'
import { PROGRESS_COLORS, type Progress } from '../status-pill'

/**
 * A node's pipeline strip (planning/conceptual/pipeline.md, Where a node is): one segment per pipe
 * in the root's snapshot, then the one-line label. The seven segment states:
 *
 * - approved: filled green;
 * - running: filled yellow, pulsing;
 * - waiting on you (Start, Accept, a reply): hollow, ringed red;
 * - stale: hatched grey;
 * - paused on a concern it threw: hollow, dashed;
 * - failed (Retry waits on you): filled red;
 * - not reached: a faint outline.
 *
 * A segment showing a run or a Start over a stale approval keeps the hatching underneath.
 */

const ATTENTION = PROGRESS_COLORS['needs-work']
const HATCH = 'repeating-linear-gradient(135deg, var(--color-text-muted) 0 1.5px, transparent 1.5px 4px)'
/** The hatching over a fill: darker stripes, so they show on yellow and red. */
const HATCH_OVER = 'repeating-linear-gradient(135deg, rgb(0 0 0 / 0.45) 0 1.5px, transparent 1.5px 4px)'

const LOOK: Record<SegmentState, { style: CSSProperties; className?: string; word: string }> = {
  approved: { style: { backgroundColor: PROGRESS_COLORS.complete, borderColor: PROGRESS_COLORS.complete }, word: 'approved' },
  running: { style: { backgroundColor: PROGRESS_COLORS.working, borderColor: PROGRESS_COLORS.working }, className: 'animate-pulse', word: 'running' },
  waiting: { style: { borderColor: ATTENTION, borderWidth: 2, boxShadow: `0 0 0 2px ${ATTENTION}40` }, word: 'waiting on you' },
  stale: { style: { borderColor: 'var(--color-text-muted)', backgroundImage: HATCH }, word: 'stale: an earlier pipe approved since' },
  paused: { style: { borderColor: 'var(--color-text-muted)', borderStyle: 'dashed', borderWidth: 1.5 }, word: 'paused on a concern' },
  failed: { style: { backgroundColor: ATTENTION, borderColor: ATTENTION }, word: 'failed' },
  empty: { style: { borderColor: 'color-mix(in srgb, var(--color-text-muted) 45%, transparent)' }, word: 'not reached' },
}

const WAIT_WORDS = { start: 'waiting for your Start', accept: 'waiting for your Accept', reply: 'waiting for your reply', retry: 'failed: Retry waits on you' } as const

/** A segment's hover text: "Dialogue: waiting for your Accept". */
export function describeSegment(segment: Segment, names: Record<string, string>) {
  const name = names[segment.pipe] ?? segment.pipe
  const what = (segment.state === 'waiting' || segment.state === 'failed') && segment.waitingFor ? WAIT_WORDS[segment.waitingFor] : LOOK[segment.state].word
  return `${name}: ${what}${segment.stale && segment.state !== 'stale' ? ' (over a stale approval)' : ''}`
}

function SegmentMark({ segment, names, size }: { segment: Segment; names: Record<string, string>; size: 'sm' | 'md' }) {
  const look = LOOK[segment.state]
  const style: CSSProperties = { ...look.style }
  // Something else shown over a stale approval keeps the hatching, over its fill if it has one
  if (segment.stale && segment.state !== 'stale') style.backgroundImage = style.backgroundColor ? HATCH_OVER : HATCH
  const dims = size === 'md' ? 'h-3 w-5' : 'h-2.5 w-4'
  const label = describeSegment(segment, names)
  return <span role="img" aria-label={label} title={label} className={`inline-block shrink-0 rounded-[3px] border ${dims} ${look.className ?? ''}`} style={style} />
}

/**
 * The strip and its label. `link` gives a segment somewhere to go when pressed (the node its run
 * is on, or the node its concern waits on); leave it out where the strip sits inside a link.
 */
export function PipelineStrip({
  strip,
  names = {},
  problem,
  size = 'sm',
  link,
}: {
  strip: NodeStrip | null
  names?: Record<string, string>
  problem?: string
  size?: 'sm' | 'md'
  link?: (segment: Segment) => string | undefined
}) {
  if (!strip) return <span className="text-xs text-text-muted" title={problem}>No pipeline</span>
  const waiting = strip.segments.some((s) => s.state === 'waiting' || s.state === 'failed')
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span className="inline-flex items-center gap-[3px]">
        {strip.segments.map((segment) => {
          const to = link?.(segment)
          const mark = <SegmentMark segment={segment} names={names} size={size} />
          return to ? (
            <Link key={segment.pipe} to={to} className="inline-flex rounded-[3px] hover:brightness-125">
              {mark}
            </Link>
          ) : (
            <span key={segment.pipe} className="inline-flex">
              {mark}
            </span>
          )
        })}
      </span>
      {strip.label && (
        <span className={`truncate whitespace-nowrap text-sm ${waiting ? 'font-medium' : 'text-text-muted'}`} style={waiting ? { color: ATTENTION } : undefined}>
          {strip.label}
        </span>
      )}
    </span>
  )
}

/** A root's pill: a word or two for the whole tree, red while something waits on you. */
export function PipelinePill({ pill, acting, names = {}, className = '' }: { pill: RootPill | null; acting: boolean; names?: Record<string, string>; className?: string }) {
  if (!pill) return null
  const color = pillColor(pill, acting)
  // With several waiting, the hover lists them
  const title = pill.waiting.length > 1 ? pill.waiting.map((w) => `${w.title}: ${waitingWords(names[w.pipe] ?? w.pipe, w.for)}`).join('\n') : pill.label
  return (
    <span
      title={title}
      className={`inline-flex max-w-full items-center truncate whitespace-nowrap rounded-full border px-2 text-xs leading-5 ${className}`}
      style={{ borderColor: color, color, background: `color-mix(in srgb, ${color} 12%, transparent)` }}
    >
      <span className="truncate">{pill.label}</span>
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

/** A root's pill colour: red while something waits on you, yellow while a run goes, green once done, grey otherwise. */
export function pillColor(pill: RootPill | null, acting: boolean) {
  if (pill?.waiting.length) return ATTENTION
  if (acting) return PROGRESS_COLORS.working
  if (pill?.label === 'Shipped' || pill?.label === 'Signed off') return PROGRESS_COLORS.complete
  return 'var(--color-text-muted)'
}
