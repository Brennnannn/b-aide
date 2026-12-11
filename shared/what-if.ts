/**
 * What happens if (planning/conceptual/pipeline.md, The Pipeline tab; planning/pipeline-build.md,
 * chunk 10): a practice run of a pipeline, read rather than tried. No agent or command runs: a
 * walk over a fixed stub tree hands made-up approvals and runs to `pipelineState`, the code that
 * decides real endeavors, and writes down each step. Pure: no Node or DOM imports.
 *
 * The stub's assumptions: every pipe does its work and offers when it runs; a concern changes its
 * target's work, so the redos between it and the thrower change theirs too and wait for your
 * Accept where their Approves says so; you press whatever a step waits for.
 */

import { pipelineState, type Approval, type PipelineSnapshot, type PipelineState, type RunState, type SnapshotPipe, type StateNode } from './node-state'
import { SIGN_OFF } from './pipeline'

/** The stub tree: a root with two children, one split in two. */
export const STUB_TREE: StateNode[] = [
  { id: 'r', parentId: null, title: 'Root' },
  { id: 'r.aaaaa', parentId: 'r', title: 'A' },
  { id: 'r.bbbbb', parentId: 'r', title: 'B' },
  { id: 'r.bbbbb.ccccc', parentId: 'r.bbbbb', title: 'B1' },
  { id: 'r.bbbbb.ddddd', parentId: 'r.bbbbb', title: 'B2' },
]
/** The node a concern is about. */
const ON = 'r.aaaaa'
const title = (id: string) => STUB_TREE.find((n) => n.id === id)?.title ?? id

export type WhatIfCase = { kind: 'approve' } | { kind: 'concern'; from: string; to: string } | { kind: 'fail'; pipe: string }

/** The cases the picker offers for a pipeline (pipeline.md, The Pipeline tab: the routes). */
export function whatIfCases(pipes: SnapshotPipe[]): { key: string; label: string; value: WhatIfCase }[] {
  const out: { key: string; label: string; value: WhatIfCase }[] = [{ key: 'approve', label: 'Every pipe approves in turn', value: { kind: 'approve' } }]
  const signOff = pipes.findIndex((p) => p.id === SIGN_OFF)
  // A pipe after the merge has nothing upstream to send a concern to: it can only ask you
  pipes.forEach((from, i) => {
    if (signOff >= 0 && i > signOff) return
    for (let j = 0; j < i; j++) {
      const to = pipes[j]!
      out.push({
        key: `concern:${from.id}:${to.id}`,
        label: from.id === SIGN_OFF ? `You send Sign-off back to ${to.name} on ${title(ON)}` : `${from.name} throws a concern at ${to.name} on ${title(ON)}`,
        value: { kind: 'concern', from: from.id, to: to.id },
      })
    }
  })
  for (const p of pipes) out.push({ key: `fail:${p.id}`, label: `${p.name} fails`, value: { kind: 'fail', pipe: p.id } })
  return out
}

/** One step of the walk: which pipe, what it does, on which nodes, the approvals that stop counting, and what it waits on you for. */
export type WhatIfRow = { pipe: string; does: string; nodes: string[]; stale: string[]; waits: string | null }

type Run = RunState & { order: number }

/** Walks `snapshot` through `which` on the stub tree. */
export function whatIf(snapshot: PipelineSnapshot, which: WhatIfCase): WhatIfRow[] {
  const pipes = snapshot.pipes
  const index = new Map(pipes.map((p, i) => [p.id, i]))
  const name = (id: string) => pipes.find((p) => p.id === id)?.name ?? id
  const step = (id: string) => pipes[index.get(id)!]!
  const approvals: Approval[] = []
  let runs: Run[] = []
  let clock = 0
  let thrown = false
  let failed = false
  const rows: WhatIfRow[] = []
  const state = (): PipelineState => pipelineState(snapshot, STUB_TREE, approvals, runs)
  const titles = (ids: string[]) => STUB_TREE.filter((n) => ids.includes(n.id)).map((n) => n.title)

  /** Approvals that were current and aren't any more, as "Scope on A". */
  const staleSince = (before: PipelineState, after: PipelineState) => {
    const out = new Map<string, string[]>()
    for (const [node, strip] of before.strips) {
      strip.segments.forEach((segment, i) => {
        const now = after.strips.get(node)?.segments[i]
        if (segment.state === 'approved' && now && (now.state === 'stale' || now.stale)) out.set(segment.pipe, [...(out.get(segment.pipe) ?? []), title(node)])
      })
    }
    return [...out].map(([pipe, nodes]) => `${name(pipe)} on ${nodes.join(', ')}`)
  }
  const land = (run: Run) => {
    approvals.push({ commit: `stub${clock}`, pos: -++clock, pipe: run.pipe, unit: run.unit, nodes: run.nodes })
    runs = runs.filter((r) => r !== run)
  }
  const landAll = (batch: Run[], does: string, waits: string | null) => {
    const before = state()
    for (const r of batch) land(r)
    rows.push({ pipe: name(batch[0]!.pipe), does, nodes: titles(batch.flatMap((r) => r.nodes)), stale: staleSince(before, state()), waits })
  }
  /** Throws the case's concern from `run`: it pauses, and the target's agent runs at once on the unit holding the node. */
  const throwFrom = (run: Run, mine: boolean) => {
    if (which.kind !== 'concern') return
    thrown = true
    const target = step(which.to)
    let unit = ON
    let nodes = [ON]
    if (target.appliesTo !== 'node') {
      const latest = [...approvals].sort((a, b) => a.pos - b.pos).find((a) => a.pipe === which.to && a.nodes.includes(ON))
      if (latest) ({ unit, nodes } = latest)
    }
    run.status = 'paused'
    run.pausedOn = ON
    run.concern = { pipe: which.to, units: [unit] }
    runs.push({ pipe: which.to, unit, nodes, status: 'running', order: ++clock })
    rows.push({
      pipe: name(run.pipe),
      does: mine ? `You Decline and send it back to ${name(which.to)} on ${title(ON)}; ${name(which.to)} runs on it at once` : `Throws a concern at ${name(which.to)} on ${title(ON)} and pauses; ${name(which.to)} runs on it at once`,
      nodes: titles(nodes),
      stale: [],
      waits: mine ? 'your Decline' : null,
    })
  }
  const byPipe = (list: Run[]) => {
    const first = [...list].sort((a, b) => index.get(a.pipe)! - index.get(b.pipe)! || a.order - b.order)[0]
    return first ? list.filter((r) => r.pipe === first.pipe) : []
  }

  for (let guard = 0; guard < 200; guard++) {
    const st = state()

    // Runs going finish: they offer, throw the case's concern, or fail
    const going = byPipe(runs.filter((r) => r.status === 'running'))
    if (going.length) {
      const pipe = step(going[0]!.pipe)
      const offering: Run[] = []
      for (const run of going) {
        if (which.kind === 'fail' && which.pipe === run.pipe && !failed) {
          failed = true
          rows.push({ pipe: pipe.name, does: 'Fails (a crash, its turn limit, or a failed step)', nodes: titles(run.nodes), stale: [], waits: 'your Retry' })
          continue // Retried: it runs again, and finishes on the next step
        }
        if (which.kind === 'concern' && which.from === run.pipe && which.from !== SIGN_OFF && !thrown && run.nodes.includes(ON)) {
          throwFrom(run, false)
          continue
        }
        offering.push(run)
      }
      if (offering.length) {
        if (pipe.approves === 'you') {
          for (const r of offering) {
            r.status = 'waiting'
            r.waitingFor = 'accept'
          }
          rows.push({ pipe: pipe.name, does: 'Offers its approval', nodes: titles(offering.flatMap((r) => r.nodes)), stale: [], waits: 'your Accept' })
        } else landAll(offering, 'Offers, and lands its approval once its rules pass', null)
      }
      continue
    }

    // Offers waiting for your Accept: you Accept, or Decline Sign-off back in the case
    const offered = byPipe(runs.filter((r) => r.status === 'waiting'))
    if (offered.length) {
      if (which.kind === 'concern' && which.from === SIGN_OFF && offered[0]!.pipe === SIGN_OFF && !thrown) {
        throwFrom(offered[0]!, true)
        continue
      }
      landAll(offered, offered[0]!.pipe === SIGN_OFF ? 'You Sign off: it merges into complete' : 'You Accept: it lands its approval', null)
      continue
    }

    // Automatic starts and redos start by themselves, one at a time (as autoStart does after a landing)
    const auto = st.starts.find((s) => s.startable && (step(s.pipe).starts === 'automatically' || s.redo))
    if (auto) {
      runs.push({ pipe: auto.pipe, unit: auto.unit, nodes: auto.nodes, status: 'running', order: ++clock })
      rows.push({ pipe: name(auto.pipe), does: auto.redo ? 'Redoes its work after the change, by itself' : 'Starts by itself', nodes: titles(auto.nodes), stale: [], waits: null })
      continue
    }

    // A paused thrower whose concern is settled carries on
    const resume = st.resumes[0]
    if (resume) {
      const run = runs.find((r) => r.pipe === resume.pipe && r.unit === resume.unit)!
      run.status = 'running'
      delete run.concern
      delete run.pausedOn
      rows.push({ pipe: name(run.pipe), does: 'Resumes with the changes', nodes: titles(run.nodes), stale: [], waits: null })
      continue
    }

    // Starts asked of you: you press each, the earliest pipe's together
    const asked = st.starts.filter((s) => s.waitsOnYou)
    if (asked.length) {
      const first = asked.sort((a, b) => index.get(a.pipe)! - index.get(b.pipe)!)[0]!.pipe
      const mine = asked.filter((s) => s.pipe === first)
      for (const s of mine) runs.push({ pipe: s.pipe, unit: s.unit, nodes: s.nodes, status: 'running', order: ++clock })
      rows.push({ pipe: name(first), does: mine.length > 1 ? 'Starts on your press, on each node' : 'Starts on your press', nodes: titles(mine.flatMap((s) => s.nodes)), stale: [], waits: `Start ${name(first)}` })
      continue
    }

    rows.push({ pipe: '', does: `Nothing more happens: ${st.pill.label}`, nodes: [], stale: [], waits: null })
    return rows
  }
  rows.push({ pipe: '', does: 'The walk stopped after 200 steps without finishing.', nodes: [], stale: [], waits: null })
  return rows
}
