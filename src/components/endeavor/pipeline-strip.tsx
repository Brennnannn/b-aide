import type { NodeStrip, Segment } from '../../../shared/api-types'
import { PROGRESS_COLORS, type Progress } from '../status-pill'

/**
 * Where a node is in its pipeline, shown as one step and its next action: "Check | Reply". The
 * step is the one that matters most on the node: what waits on you, else what's paused, running
 * or stale, else the furthest complete step. Hovering lists every step with its state, one per
 * line ("Dialogue | Complete"). Red while the next action is yours.
 */

const ATTENTION = PROGRESS_COLORS['needs-work']

/** Each segment state in a word, as the step and its hover list say it. */
export function stepTerm(segment: Segment): string {
  switch (segment.state) {
    case 'approved':
      return 'Complete'
    case 'running':
      return 'Running'
    case 'waiting':
      return { start: 'Start', accept: 'Accept', reply: 'Reply', retry: 'Retry' }[segment.waitingFor ?? 'reply']
    case 'failed':
      return 'Retry'
    case 'paused':
      return 'Paused'
    case 'stale':
      return 'Stale'
    case 'empty':
      return 'Unreached'
  }
}

/** The step that matters most on a node, and whether its next action is yours. */
export function currentStep(strip: NodeStrip): { segment: Segment; yours: boolean } | null {
  const s = strip.segments
  const pick =
    s.find((x) => x.state === 'waiting' || x.state === 'failed') ??
    s.find((x) => x.state === 'paused') ??
    s.find((x) => x.state === 'running') ??
    s.find((x) => x.state === 'stale') ??
    [...s].reverse().find((x) => x.state === 'approved') ??
    s[0]
  return pick ? { segment: pick, yours: pick.state === 'waiting' || pick.state === 'failed' } : null
}

/** "Check | Reply", or `null` without a pipeline. */
export function stepText(strip: NodeStrip | null, names: Record<string, string> = {}) {
  const step = strip && currentStep(strip)
  return step ? `${names[step.segment.pipe] ?? step.segment.pipe} | ${stepTerm(step.segment)}` : null
}

/** Every step, one per line: "Dialogue | Complete". */
export function stepList(strip: NodeStrip, names: Record<string, string> = {}) {
  return strip.segments.map((s) => `${names[s.pipe] ?? s.pipe} | ${stepTerm(s)}`).join('\n')
}

export function PipelineStrip({ strip, names = {}, problem }: { strip: NodeStrip | null; names?: Record<string, string>; problem?: string }) {
  const step = strip && currentStep(strip)
  if (!strip || !step) return <span className="text-xs text-text-muted" title={problem}>No pipeline</span>
  return (
    <span title={stepList(strip, names)} className={`whitespace-nowrap text-sm ${step.yours ? 'font-medium' : 'text-text-muted'}`} style={step.yours ? { color: ATTENTION } : undefined}>
      {stepText(strip, names)}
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
