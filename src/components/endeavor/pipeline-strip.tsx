import type { NodeStrip, Segment } from '../../../shared/api-types'

/**
 * Where a node is, in the four colours its step, outline and chip share (decided 2026-12-09):
 * `needs-work` (red) when the next action is yours (Reply, Accept, Start, Retry), `working`
 * (yellow) while it carries on without you (Running, Paused, Stale), `complete` (green), and
 * `unreached` (grey). Hex, because some callers mix them with `color-mix`.
 */
export type Progress = 'complete' | 'working' | 'needs-work' | 'unreached'

export const PROGRESS_COLORS: Record<Progress, string> = {
  complete: '#22c55e', // Tailwind green-500
  working: '#eab308', // Tailwind yellow-500
  'needs-work': '#dc2626', // Tailwind red-600
  unreached: '#6b7280', // Tailwind gray-500
}

/**
 * Where a node is in its pipeline, shown as one step and its next action: "Check | Reply". The
 * step is the one that matters most on the node: what waits on you, else what's paused, running
 * or stale, else the furthest complete step. Hovering lists every step with its state, one per
 * line ("Dialogue | Complete"). In its step's colour (`segmentProgress`).
 */

/** Each segment state in a word, as the step and its hover list say it. */
export function stepTerm(segment: Segment): string {
  switch (segment.state) {
    case 'approved':
      return 'Complete'
    case 'running':
      return 'Running'
    case 'waiting':
      return { start: 'Start', accept: 'Accept', reply: 'Reply', retry: 'Retry', continue: 'Continue' }[segment.waitingFor ?? 'reply']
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
    <span title={stepList(strip, names)} className={`whitespace-nowrap text-sm ${step.yours ? 'font-medium' : ''}`} style={{ color: PROGRESS_COLORS[segmentProgress(step.segment)] }}>
      {stepText(strip, names)}
    </span>
  )
}

/** A step's colour: red when the next action is yours, yellow while it carries on without you, green when complete, grey when unreached. */
export function segmentProgress(segment: Segment): Progress {
  if (segment.state === 'waiting' || segment.state === 'failed') return 'needs-work'
  if (segment.state === 'running' || segment.state === 'paused' || segment.state === 'stale') return 'working'
  return segment.state === 'approved' ? 'complete' : 'unreached'
}

/** A node's colour, for its step, outline and chip: its current step's. */
export function stripProgress(strip: NodeStrip | null): Progress {
  const step = strip && currentStep(strip)
  return step ? segmentProgress(step.segment) : 'unreached'
}

/**
 * Every node's colour, plus whether it and everything under it is complete (for the child count
 * and the tree map's lines).
 */
export function rollUpStrips(nodes: { id: string; parentId: string | null; strip: NodeStrip | null }[]) {
  const children = new Map<string, string[]>()
  for (const node of nodes) if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id])
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const done = new Map<string, boolean>()
  const visit = (id: string): boolean => {
    const known = done.get(id)
    if (known !== undefined) return known
    const result = stripProgress(byId.get(id)!.strip) === 'complete' && (children.get(id) ?? []).every(visit)
    done.set(id, result)
    return result
  }
  const progress = new Map<string, Progress>()
  for (const node of nodes) {
    visit(node.id)
    progress.set(node.id, stripProgress(node.strip))
  }
  return { progress, done }
}
