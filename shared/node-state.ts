/**
 * Where each node is in its root's pipeline (planning/conceptual/pipeline.md, Where a node is;
 * Cardinality; The root's pill), worked out from approvals and runs. Pure: the server reads the
 * approval commits from git and the runs from B-aide's state, and hands both in. Shared by the
 * local API and the UI. No Node or DOM imports.
 *
 * - An approval is a commit with `B-aide-Pipe:`, `B-aide-Unit:` and one `B-aide-Node:` per tree
 *   node it covers (planning/pipeline-build.md, Approvals: commits with trailers).
 * - A node's approval by pipe P is **current** when it comes after that node's latest approval by
 *   every earlier pipe in the root's snapshot. Otherwise it's **stale**.
 * - Runs (running, waiting on you, paused on a concern, failed) are program state.
 */

import type { AppliesTo, Approves, Starts } from './pipeline'

// ---- Inputs ----

/** One pipe of the root's snapshot, with its name (and kind, when its file reads) from its `pipe.md` on `complete`. */
export type SnapshotPipe = { id: string; name: string; appliesTo: AppliesTo; starts: Starts; approves: Approves; kind?: 'agent' | 'mechanical' | 'sign-off' }

/** The root's pipeline as its endeavor branch holds it: the snapshot it was started with. */
export type PipelineSnapshot = { id: string; name: string; pipes: SnapshotPipe[] }

/** A tree node, as far as this needs it. */
export type StateNode = { id: string; parentId: string | null; title: string }

/**
 * An approval commit for this root, read from its trailers. `pos` is its place in the branch's
 * history, newest first (0 is the tip's side), so a smaller `pos` is a later approval.
 */
export type Approval = { commit: string; pos: number; pipe: string; unit: string; nodes: string[] }

/**
 * A run of a pipe on a unit (program state):
 * - `running`: going now (a usage-limit pause still counts: code brings it back by itself);
 * - `waiting`: on you, for your Accept of an offered approval, or your reply to its question;
 * - `paused`: on a concern it threw, at `pausedOn`;
 * - `failed`: turn limit or crash, or a mechanical pipe's step failed; your Retry;
 * - `aborted`: you aborted a mechanical procedure; it starts again only on your press, even when
 *   the pipe starts automatically (pipeline.md, Sign-off and publish: Publish again).
 */
export type RunState = {
  pipe: string
  unit: string
  /** The tree nodes it covers: its batch. */
  nodes: string[]
  status: 'running' | 'waiting' | 'paused' | 'failed' | 'aborted'
  /** `continue`: paused at a mechanical rule's `confirm` step, for your Continue or Abort. */
  waitingFor?: 'accept' | 'reply' | 'continue'
  /** Paused: the node its concern is waiting on. */
  pausedOn?: string
  /**
   * Paused: what its concern targets (planning/pipeline-build.md, chunk 7): the pipe, and the
   * units it runs on to settle it (nodes for a node pipe, a consolidated unit otherwise, or the
   * thrower's own unit for a concern that brings its own input).
   */
  concern?: { pipe: string; units: string[] }
}

// ---- Outputs ----

/** The seven segment states (pipeline.md, Where a node is), in the words the code uses. */
export type SegmentState = 'approved' | 'running' | 'waiting' | 'stale' | 'paused' | 'failed' | 'empty'

/** What a ringed segment waits on you for. A failed segment waits for your Retry; a `confirm` step for your Continue. */
export type WaitingFor = 'start' | 'accept' | 'reply' | 'retry' | 'continue'

/**
 * One pipe's segment on a node's strip. `stale` is also set when the segment shows something
 * else (a run, a Start) over an approval that isn't current, so the strip can show both.
 */
export type Segment = {
  pipe: string
  state: SegmentState
  waitingFor?: WaitingFor
  stale?: boolean
  /** The unit its run, Start or latest approval is on. */
  unit?: string
  /** Paused: the node its concern waits on. */
  pausedOn?: string
}

/**
 * A node's strip, one segment per pipe in the snapshot's order, and the one-line label beside it.
 * `holding`: paused runs whose concern waits on this node ("Holding up Build").
 */
export type NodeStrip = { segments: Segment[]; label: string; holding?: { pipe: string; unit: string }[] }

/**
 * One thing waiting on you, for the pill and notifications. `node` is the unit's top node, with
 * its `title` and its ancestors' titles (`path`, the root first, its parent last).
 */
export type WaitingItem = { pipe: string; unit: string; node: string; for: WaitingFor; title: string; path: string[] }

/** What a wait asks of you, in the strip's words: "Start Check", "Dialogue: your Accept". */
export const waitingWords = (pipeName: string, wait: WaitingFor) =>
  ({ start: `Start ${pipeName}`, accept: `${pipeName}: your Accept`, reply: `${pipeName}: your reply`, retry: `${pipeName}: Retry`, continue: `${pipeName}: Continue` })[wait]

/** A root's pill: a word or two for the whole tree, and everything waiting on you in it. */
export type RootPill = { label: string; waiting: WaitingItem[] }

/**
 * Whether a pipe can start on a unit (pipeline.md, Sub-tree, defined), with the reasons:
 * - `at`: the node it's pressed on (an artifact pipe's unit's top node);
 * - `nodes`: everything the unit covers: the node, the sub-tree, or the previous pipe's artifact;
 * - `waitingOn`: nodes without a current approval from the previous pipe or a later one;
 * - `batch`: nodes whose approval by this pipe is missing or stale; the rest of `nodes` are `context`;
 * - `overlap`: nodes in a run of this pipe or a later one, which stops it starting;
 * - `waitsOnYou`: it starts manually, can start, and is where your Start is asked for (for a
 *   sub-tree pipe, the topmost such node: a node inside it isn't asked separately).
 * - `pressable`: it starts manually and your press would start it now: the wait is met and
 *   nothing overlaps, even when the batch is empty. Pressed on a unit it has already approved,
 *   it runs again on the whole unit (a node's Dialogue reopened, decided 2026-12-08); that's
 *   never asked for, and an automatic pipe never starts this way.
 */
export type PipeStart = {
  pipe: string
  unit: string
  at: string
  nodes: string[]
  waitMet: boolean
  waitingOn: string[]
  batch: string[]
  context: string[]
  overlap: string[]
  startable: boolean
  waitsOnYou: boolean
  pressable: boolean
  /** A redo after a concern (chunk 7): a pipe between a paused thrower's target and the thrower, on its nodes. It starts by itself. */
  redo: boolean
}

export type PipelineState = {
  strips: Map<string, NodeStrip>
  pill: RootPill
  /** Every unit each pipe could be pressed on now, startable or not, by pipe ID. */
  starts: PipeStart[]
  /** Paused throwers that can resume now: their concern is settled, their wait met, and nothing in between is going. */
  resumes: { pipe: string; unit: string }[]
}

// ---- Work ----

export const consolidatedUnit = (top: string, pipe: string) => `${top}@${pipe}`
/** A unit's top node: the tree node itself, or the node a consolidation was pressed on. */
export const unitTop = (unit: string) => unit.split('@')[0]!

const inSubtree = (id: string, top: string) => id === top || id.startsWith(top + '.')

/** Where every node of one root is in its pipeline. */
export function pipelineState(snapshot: PipelineSnapshot, nodes: StateNode[], approvals: Approval[], runs: RunState[]): PipelineState {
  const pipes = snapshot.pipes
  const index = new Map(pipes.map((p, i) => [p.id, i]))
  const ids = nodes.map((n) => n.id)
  const known = new Set(ids)
  const title = (id: string) => nodes.find((n) => n.id === id)?.title ?? id
  const rootId = nodes.find((n) => n.parentId === null)?.id ?? ids[0] ?? ''

  // Each node's latest approval by each pipe: the first met, newest first
  const latest = new Map<string, Map<string, Approval>>()
  for (const approval of [...approvals].sort((a, b) => a.pos - b.pos)) {
    if (!index.has(approval.pipe)) continue
    for (const node of approval.nodes) {
      if (!known.has(node)) continue
      const byPipe = latest.get(node) ?? new Map<string, Approval>()
      if (!byPipe.has(approval.pipe)) byPipe.set(approval.pipe, approval)
      latest.set(node, byPipe)
    }
  }
  const approvalOf = (node: string, i: number) => latest.get(node)?.get(pipes[i]!.id)

  /** Approved by pipe i, and after its latest approval by every earlier pipe. */
  const current = (node: string, i: number) => {
    const mine = approvalOf(node, i)
    if (!mine) return false
    for (let j = 0; j < i; j++) {
      const earlier = approvalOf(node, j)
      if (earlier && earlier.pos < mine.pos) return false
    }
    return true
  }
  /** Has a current approval from pipe i or any later one. */
  const reached = (node: string, i: number) => {
    for (let j = i; j < pipes.length; j++) if (current(node, j)) return true
    return false
  }
  /**
   * A paused thrower lets the pipes from its concern's target down to the one before it work on
   * its nodes: they're the redo (decided 2026-12-10). It still holds them against itself and later pipes.
   */
  const between = (r: RunState, i: number) => r.status === 'paused' && Boolean(r.concern) && (index.get(r.concern!.pipe) ?? Infinity) <= i && i < (index.get(r.pipe) ?? -1)
  /** Runs of pipe i or a later one, on any of `on`. An aborted run holds nothing. */
  const runningFrom = (i: number, on: string[]) => {
    const set = new Set(on)
    return runs.filter((r) => r.status !== 'aborted' && !between(r, i) && (index.get(r.pipe) ?? -1) >= i && r.nodes.some((n) => set.has(n)))
  }
  /** A start that's a redo: pipe i lies strictly between a paused thrower's target and the thrower, on the thrower's nodes and unit. */
  const redoFor = (i: number, unit: string, covered: string[]) =>
    runs.some((r) => {
      if (!between(r, i) || index.get(r.concern!.pipe) === i || !r.nodes.some((n) => covered.includes(n))) return false
      return pipes[i]!.appliesTo === 'node' || unit === r.unit || unitTop(unit) === unitTop(r.unit)
    })
  /** You aborted pipe i's procedure on this unit: only your press starts it again. */
  const aborted = (i: number, unit: string) => runs.some((r) => r.status === 'aborted' && r.pipe === pipes[i]!.id && r.unit === unit)

  // ---- Starts: every unit each pipe could be pressed on ----

  const starts: PipeStart[] = []
  const evaluate = (i: number, unit: string, at: string, covered: string[]): PipeStart => {
    const waitingOn = i === 0 ? [] : covered.filter((n) => !reached(n, i - 1))
    const batch = covered.filter((n) => !current(n, i))
    const busy = runningFrom(i, covered)
    const overlap = covered.filter((n) => busy.some((r) => r.nodes.includes(n)))
    const again = aborted(i, unit)
    const startable = waitingOn.length === 0 && batch.length > 0 && overlap.length === 0 && !again
    const redo = redoFor(i, unit, covered)
    return {
      pipe: pipes[i]!.id,
      unit,
      at,
      nodes: covered,
      waitMet: waitingOn.length === 0,
      waitingOn,
      batch,
      context: covered.filter((n) => !batch.includes(n)),
      overlap,
      startable,
      waitsOnYou: false,
      pressable: (pipes[i]!.starts === 'manually' || again) && waitingOn.length === 0 && overlap.length === 0,
      redo,
    }
  }

  pipes.forEach((pipe, i) => {
    if (pipe.appliesTo === 'node') {
      for (const id of ids) starts.push(evaluate(i, id, id, [id]))
    } else if (pipe.appliesTo === 'sub-tree' || pipe.appliesTo === 'root') {
      const tops = pipe.appliesTo === 'root' ? [rootId] : ids
      for (const top of tops) starts.push(evaluate(i, consolidatedUnit(top, pipe.id), top, ids.filter((n) => inSubtree(n, top))))
    } else {
      // An artifact pipe runs on the previous pipe's artifacts: nodes grouped by the unit of their latest approval by it
      const groups = new Map<string, string[]>()
      for (const id of ids) {
        const previous = i > 0 ? approvalOf(id, i - 1) : undefined
        if (previous) groups.set(previous.unit, [...(groups.get(previous.unit) ?? []), id])
      }
      for (const [unit, covered] of groups) starts.push(evaluate(i, unit, unitTop(unit), covered))
    }
  })

  // Your Start is asked for where a manual pipe can start; for a sub-tree pipe, only at the topmost such node
  const startableAt = new Set(starts.filter((s) => s.startable).map((s) => `${s.pipe} ${s.at}`))
  for (const s of starts) {
    // A redo starts by itself: it never asks for your Start
    if (!s.startable || s.redo || pipes[index.get(s.pipe)!]!.starts !== 'manually') continue
    if (pipes[index.get(s.pipe)!]!.appliesTo === 'sub-tree') {
      let above = false
      for (let at = parentId(s.at); at; at = parentId(at)) if (startableAt.has(`${s.pipe} ${at}`)) above = true
      if (above) continue
    }
    s.waitsOnYou = true
  }
  // An aborted procedure waits on your Start, whatever its pipe's Starts says
  for (const s of starts) if (s.pressable && aborted(index.get(s.pipe)!, s.unit)) s.waitsOnYou = true

  // ---- Strips ----

  const strips = new Map<string, NodeStrip>()
  for (const id of ids) {
    const segments: Segment[] = pipes.map((pipe, i) => {
      const approval = approvalOf(id, i)
      const isCurrent = current(id, i)
      const stale = Boolean(approval) && !isCurrent
      const run = runs.find((r) => r.pipe === pipe.id && r.nodes.includes(id))
      const withStale = (segment: Segment): Segment => (stale ? { ...segment, stale: true } : segment)
      if (run?.status === 'aborted') return withStale({ pipe: pipe.id, state: 'waiting', waitingFor: 'start', unit: run.unit })
      if (run) {
        if (run.status === 'waiting') return withStale({ pipe: pipe.id, state: 'waiting', waitingFor: run.waitingFor ?? 'reply', unit: run.unit })
        if (run.status === 'failed') return withStale({ pipe: pipe.id, state: 'failed', waitingFor: 'retry', unit: run.unit })
        if (run.status === 'paused') return withStale({ pipe: pipe.id, state: 'paused', unit: run.unit, ...(run.pausedOn ? { pausedOn: run.pausedOn } : {}) })
        return withStale({ pipe: pipe.id, state: 'running', unit: run.unit })
      }
      const start = starts.find((s) => s.pipe === pipe.id && s.waitsOnYou && s.batch.includes(id))
      if (start) return withStale({ pipe: pipe.id, state: 'waiting', waitingFor: 'start', unit: start.unit })
      if (approval) return { pipe: pipe.id, state: isCurrent ? 'approved' : 'stale', unit: approval.unit }
      return { pipe: pipe.id, state: 'empty' }
    })
    // Holding up a thrower while its concern's target still has work open here; once it approves, the mark goes
    const open = (r: RunState, u: string) => runs.some((o) => o !== r && o.pipe === r.concern!.pipe && o.unit === u)
    const holding = runs.filter((r) => r.status === 'paused' && r.concern?.units.some((u) => unitTop(u) === id && open(r, u))).map((r) => ({ pipe: r.pipe, unit: r.unit }))
    strips.set(id, { segments, label: stripLabel(segments, pipes, title), ...(holding.length ? { holding } : {}) })
  }

  // ---- Resumes: paused throwers whose concern is settled ----

  const resumes: { pipe: string; unit: string }[] = []
  for (const r of runs) {
    if (r.status !== 'paused' || !r.concern) continue
    const from = index.get(r.concern.pipe)
    const to = index.get(r.pipe)
    if (from === undefined || to === undefined) continue
    // Settled: the target has no run or open conversation left on the concern's units
    if (runs.some((o) => o !== r && o.pipe === r.concern!.pipe && r.concern!.units.includes(o.unit))) continue
    // Nothing between the target and the thrower is going on its nodes or unit, and no redo waits to start
    const going = runs.some((o) => o !== r && o.status !== 'aborted' && index.get(o.pipe)! >= from && index.get(o.pipe)! < to && (o.unit === r.unit || o.nodes.some((n) => r.nodes.includes(n))))
    if (going) continue
    if (starts.some((s) => s.redo && s.startable && index.get(s.pipe)! >= from && index.get(s.pipe)! < to)) continue
    const own = starts.find((s) => s.pipe === r.pipe && s.unit === r.unit)
    if (own && !own.waitMet) continue
    resumes.push({ pipe: r.pipe, unit: r.unit })
  }

  // ---- The pill ----

  const waiting: WaitingItem[] = []
  const seen = new Set<string>()
  const path = (id: string) => {
    const titles: string[] = []
    for (let at = parentId(id); at; at = parentId(at)) titles.unshift(title(at))
    return titles
  }
  const add = (wait: Omit<WaitingItem, 'title' | 'path'>) => {
    const item: WaitingItem = { ...wait, title: title(wait.node), path: path(wait.node) }
    const key = `${item.pipe} ${item.unit} ${item.for}`
    if (seen.has(key)) return
    seen.add(key)
    waiting.push(item)
  }
  for (const run of runs) {
    if (!index.has(run.pipe) || !run.nodes.some((n) => known.has(n))) continue
    if (run.status === 'waiting') add({ pipe: run.pipe, unit: run.unit, node: unitTop(run.unit), for: run.waitingFor ?? 'reply' })
    if (run.status === 'failed') add({ pipe: run.pipe, unit: run.unit, node: unitTop(run.unit), for: 'retry' })
  }
  for (const s of starts) if (s.waitsOnYou) add({ pipe: s.pipe, unit: s.unit, node: s.at, for: 'start' })
  waiting.sort((a, b) => index.get(a.pipe)! - index.get(b.pipe)!)

  return { strips, pill: { label: pillLabel(), waiting }, starts, resumes }

  function pillLabel(): string {
    const name = (pipe: string) => pipes[index.get(pipe)!]!.name
    if (waiting.length > 1) return `${waiting.length} waiting on you`
    if (waiting.length === 1) {
      const item = waiting[0]!
      const what = { start: `Start ${name(item.pipe)}`, accept: 'your Accept', reply: 'your reply', retry: `Retry ${name(item.pipe)}`, continue: `Continue ${name(item.pipe)}` }[item.for]
      // Always named by the unit's top node ("Disputes: your reply"), a root-wide pipe too (decided 2026-12-08)
      return `${item.title}: ${what}`
    }
    // Otherwise the earliest pipe with work going: the tree's furthest-behind point
    const going = runs.filter((r) => r.status !== 'aborted' && index.has(r.pipe) && r.nodes.some((n) => known.has(n))).map((r) => index.get(r.pipe)!)
    if (going.length) return pipes[Math.min(...going)]!.name
    // Nothing going: done, or the earliest pipe a node hasn't reached
    for (let i = 0; i < pipes.length; i++) if (ids.some((n) => !reached(n, i))) return pipes[i]!.name
    return pipes[pipes.length - 1]?.id === 'sign-off' ? 'Signed off' : 'Shipped'
  }
}

const parentId = (id: string) => {
  const dot = id.lastIndexOf('.')
  return dot < 0 ? null : id.slice(0, dot)
}

/**
 * The one thing that matters, beside the strip (pipeline.md, Where a node is): what waits on you
 * (the earliest pipe's), else a paused or running run, else the furthest current approval.
 */
function stripLabel(segments: Segment[], pipes: SnapshotPipe[], title: (id: string) => string): string {
  const name = (pipe: string) => pipes.find((p) => p.id === pipe)?.name ?? pipe
  const waiting = segments.find((s) => s.state === 'waiting' || s.state === 'failed')
  if (waiting) {
    return waitingWords(name(waiting.pipe), waiting.waitingFor ?? 'reply')
  }
  const paused = segments.find((s) => s.state === 'paused')
  if (paused) return paused.pausedOn ? `${name(paused.pipe)}: paused on ${title(paused.pausedOn)}` : `${name(paused.pipe)}: paused`
  const running = segments.find((s) => s.state === 'running')
  if (running) return `${name(running.pipe)} running`
  const approved = [...segments].reverse().find((s) => s.state === 'approved')
  return approved ? `${name(approved.pipe)} ✓` : ''
}

const CARD_ORDER = ['waiting', 'running', 'failed', 'paused'] as const
const active = (s: Segment, st: (typeof CARD_ORDER)[number]) => s.state === st && Boolean(s.unit) && !(st === 'waiting' && s.waitingFor === 'start')

/**
 * The run a node's card acts on (decided 2026-12-09): a run whose unit's top is this node, from
 * any covered node's strip, so a consolidated unit's runs (Scope, then Build on its plan) are on
 * the card of the node they were started on; what waits on you first, then what's going.
 */
export function cardRun(state: PipelineState, id: string): Segment | undefined {
  const strips = [state.strips.get(id), ...state.strips.values()].filter(Boolean) as NodeStrip[]
  for (const st of CARD_ORDER) {
    for (const strip of strips) {
      const found = strip.segments.find((s) => active(s, st) && unitTop(s.unit!) === id)
      if (found) return found
    }
  }
  return undefined
}

/** A run on this node that belongs to another node's card: a consolidated unit started higher up ("Build running on Notes app"). */
export function runElsewhere(state: PipelineState, id: string): Segment | undefined {
  const segments = state.strips.get(id)?.segments ?? []
  for (const st of CARD_ORDER) {
    const found = segments.find((s) => active(s, st) && unitTop(s.unit!) !== id)
    if (found) return found
  }
  return undefined
}
