import { parsePipe, parsePipeline, SIGN_OFF } from '../../shared/pipeline'
import { pipelineState, unitTop, type Approval, type PipelineSnapshot, type PipelineState, type RunState, type StateNode } from '../../shared/node-state'
import { gitMaybe, revParse, showFile } from '../git'
import { PIPELINES_DIR, PIPES_DIR } from '../pipeline/catalog'
import { readState, type ProjectState } from '../state'
import { parentOf, type Tree } from './format'
import { completeBranch, endeavorBranch } from './store'

/**
 * Where a root's nodes are in its pipeline, read from git and B-aide's state (planning/conceptual/pipeline.md,
 * Where a node is). Never stored: approvals are commits with trailers on the branch the root's
 * pipes work on, and the root's snapshot of its pipeline is the copy on its endeavor branch. The
 * work itself is `pipelineState` in `shared/node-state.ts`.
 */

/** The branch a root's approvals are read from: its endeavor branch, or `complete` once signed off. */
export async function stateBranch(dir: string, root: string) {
  return (await revParse(dir, endeavorBranch(root))) ? endeavorBranch(root) : await completeBranch(dir)
}

/** The trailers of an approval commit (planning/pipeline-build.md, Approvals: commits with trailers). */
export const approvalTrailers = (pipe: string, unit: string, nodes: string[]) => [`B-aide-Pipe: ${pipe}`, `B-aide-Unit: ${unit}`, ...nodes.map((n) => `B-aide-Node: ${n}`)]

const inRoot = (id: string, root: string) => id === root || id.startsWith(root + '.')

/**
 * Every approval of this root's nodes on `rev`, newest first in the branch's history
 * (`--topo-order`, so a commit always comes before the commits it was made after).
 */
export async function approvalsOn(dir: string, rev: string, root: string): Promise<Approval[]> {
  const out = await gitMaybe(dir, ['log', '--topo-order', '--format=%H%x00%B%x1e', '--grep=^B-aide-Pipe: ', rev])
  const approvals: Approval[] = []
  let pos = 0
  for (const record of (out ?? '').split('\x1e')) {
    const [hash, body] = record.trim().split('\x00')
    if (!hash || !body) continue
    const at = pos++
    const pipe = body.match(/^B-aide-Pipe: (\S+)$/m)?.[1]
    const unit = body.match(/^B-aide-Unit: (\S+)$/m)?.[1]
    const nodes = [...body.matchAll(/^B-aide-Node: (\S+)$/gm)].map((m) => m[1]!).filter((n) => inRoot(n, root))
    if (!pipe || !unit || !nodes.length) continue
    approvals.push({ commit: hash, pos: at, pipe, unit, nodes })
  }
  return approvals
}

/**
 * Where a root's snapshot is: its endeavor branch, or once signed off, the endeavor tip its
 * sign-off commit merged (the commit's second parent), so a pipeline changed since doesn't reach it.
 */
async function snapshotRev(dir: string, root: string): Promise<string> {
  if (await revParse(dir, endeavorBranch(root))) return endeavorBranch(root)
  const complete = await completeBranch(dir)
  const signOff = (await gitMaybe(dir, ['log', '-1', '--format=%H', '--fixed-strings', '--all-match', '--grep=B-aide-Pipe: sign-off', `--grep=B-aide-Unit: ${root}@sign-off`, complete]))?.trim()
  return signOff ? `${signOff}^2` : complete
}

/**
 * The root's pipeline snapshot: `b-aide/pipelines/<id>.md` as its endeavor branch holds it, with
 * each pipe's name from its `pipe.md` on `complete`'s tip. A problem instead when the root names
 * no pipeline, or the file is missing or can't be read.
 */
export async function readSnapshot(dir: string, root: string, pipelineId: string | undefined): Promise<{ snapshot: PipelineSnapshot | null; problem?: string }> {
  if (!pipelineId) return { snapshot: null, problem: 'This root names no pipeline: its file has no `pipeline:` line.' }
  const rev = await snapshotRev(dir, root)
  const text = await showFile(dir, rev, `${PIPELINES_DIR}/${pipelineId}.md`)
  if (text === null) return { snapshot: null, problem: `This root's pipeline, ${pipelineId}, isn't on ${rev}.` }
  const parsed = parsePipeline(pipelineId, text)
  if (!parsed.value) return { snapshot: null, problem: parsed.problems.map((p) => p.message).join(' ') }
  const complete = await completeBranch(dir)
  const pipes = await Promise.all(
    parsed.value.pipes.map(async (step) => {
      const file = await showFile(dir, complete, `${PIPES_DIR}/${step.pipe}/pipe.md`)
      const pipe = file !== null ? parsePipe(step.pipe, file).value : null
      const name = pipe?.name ?? (step.pipe === SIGN_OFF ? 'Sign-off' : step.pipe)
      return { id: step.pipe, name, appliesTo: step.appliesTo, starts: step.starts, approves: step.approves, ...(pipe ? { kind: pipe.kind } : {}) }
    }),
  )
  return { snapshot: { id: parsed.value.id, name: parsed.value.name, pipes } }
}

/**
 * The root's runs, from B-aide's state: the pipe runner's `pipeRuns`, with a process's own record
 * (`runs`, same key) deciding running or failed while there is one. A conversation file with no
 * run record is that pipe waiting on your reply on its unit (a seed from a Split, or a concern's
 * reason).
 */
function runsOf(state: ProjectState, root: string, tree: Tree, files: Record<string, string>, snapshot: PipelineSnapshot): RunState[] {
  const has = (pipe: string) => snapshot.pipes.some((p) => p.id === pipe)
  const runs: RunState[] = Object.entries(state.pipeRuns)
    .filter(([, r]) => r.root === root)
    .map(([key, r]) => {
      const live = state.runs[key]
      const status = live ? (live.halt === 'failed' ? 'failed' : 'running') : r.status
      // A run on a concern's own input covers no node: it shows on its unit's top node
      return { pipe: r.pipe, unit: r.unit, nodes: r.nodes.length ? r.nodes : [unitTop(r.unit)], status, ...(status === 'waiting' && r.waitingFor ? { waitingFor: r.waitingFor } : {}), ...(status === 'paused' && r.pausedOn ? { pausedOn: r.pausedOn } : {}), ...(status === 'paused' && r.concern ? { concern: { pipe: r.concern.pipe, units: r.concern.units } } : {}) }
    })

  for (const name of Object.keys(files)) {
    const found = conversationOf(name, tree, has)
    if (!found || runs.some((r) => r.pipe === found.pipe && r.unit === found.unit)) continue
    runs.push({ pipe: found.pipe, unit: found.unit, nodes: [unitTop(found.unit)], status: 'waiting', waitingFor: 'reply' })
  }
  return runs
}

/** `<unit>.<pipe>.dialogue.md` → its unit and pipe, when the pipe is in the snapshot and the unit's top node exists. */
export function conversationOf(name: string, tree: Tree, has: (pipe: string) => boolean): { unit: string; pipe: string } | null {
  if (!name.endsWith('.dialogue.md')) return null
  const stem = name.slice(0, -'.dialogue.md'.length)
  const dot = stem.lastIndexOf('.')
  if (dot <= 0) return null
  const unit = stem.slice(0, dot)
  const pipe = stem.slice(dot + 1)
  return has(pipe) && tree.nodes.has(unitTop(unit)) ? { unit, pipe } : null
}

export type RootPipeline = { snapshot: PipelineSnapshot | null; problem?: string; state: PipelineState | null }

/** Where every node of a root is in its pipeline: strips, starts and the pill. */
export async function rootPipeline(dir: string, root: string, tree: Tree, files: Record<string, string>): Promise<RootPipeline> {
  const { snapshot, problem } = await readSnapshot(dir, root, tree.nodes.get(root)?.pipeline)
  if (!snapshot) return { snapshot, problem, state: null }
  const approvals = await approvalsOn(dir, await stateBranch(dir, root), root)
  const nodes: StateNode[] = [...tree.nodes.values()].map((n) => ({ id: n.id, parentId: parentOf(n.id), title: n.title }))
  const runs = runsOf(readState(dir), root, tree, files, snapshot)
  return { snapshot, state: pipelineState(snapshot, nodes, approvals, runs) }
}
