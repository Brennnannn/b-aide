import { parsePipe, parsePipeline, SIGN_OFF } from '../../shared/pipeline'
import { pipelineState, type Approval, type PipelineSnapshot, type PipelineState, type RunState, type StateNode } from '../../shared/node-state'
import { gitMaybe, revParse, showFile } from '../git'
import { PIPELINES_DIR, PIPES_DIR } from '../pipeline/catalog'
import { readState, type ProjectState } from '../state'
import { parentOf, type Tree } from './format'
import { planId } from './plan'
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
 * The root's pipeline snapshot: `b-aide/pipelines/<id>.md` as its endeavor branch holds it, with
 * each pipe's name from its `pipe.md` on `complete`'s tip. A problem instead when the root names
 * no pipeline, or the file is missing or can't be read.
 */
export async function readSnapshot(dir: string, root: string, pipelineId: string | undefined): Promise<{ snapshot: PipelineSnapshot | null; problem?: string }> {
  if (!pipelineId) return { snapshot: null, problem: 'This root names no pipeline: its file has no `pipeline:` line.' }
  const rev = await stateBranch(dir, root)
  const text = await showFile(dir, rev, `${PIPELINES_DIR}/${pipelineId}.md`)
  if (text === null) return { snapshot: null, problem: `This root's pipeline, ${pipelineId}, isn't on ${rev}.` }
  const parsed = parsePipeline(pipelineId, text)
  if (!parsed.value) return { snapshot: null, problem: parsed.problems.map((p) => p.message).join(' ') }
  const complete = await completeBranch(dir)
  const pipes = await Promise.all(
    parsed.value.pipes.map(async (step) => {
      const file = await showFile(dir, complete, `${PIPES_DIR}/${step.pipe}/pipe.md`)
      const name = (file !== null ? parsePipe(step.pipe, file).value?.name : undefined) ?? (step.pipe === SIGN_OFF ? 'Sign-off' : step.pipe)
      return { id: step.pipe, name, appliesTo: step.appliesTo, starts: step.starts, approves: step.approves }
    }),
  )
  return { snapshot: { id: parsed.value.id, name: parsed.value.name, pipes } }
}

/**
 * The root's runs, from B-aide's state. Runs of pipes (`pipeRuns`) are the generic runner's
 * (chunk 3). Until it lands, today's Dialogue and scoping are read as the runs of the pipes
 * with IDs `dialogue` and `scope`, as their settings already are: a Dialogue file with nothing
 * running is Dialogue waiting on your reply, and a waiting draft plan is Scope waiting on your Accept.
 */
function runsOf(state: ProjectState, root: string, tree: Tree, files: Record<string, string>, snapshot: PipelineSnapshot): RunState[] {
  const has = (pipe: string) => snapshot.pipes.some((p) => p.id === pipe)
  const runs: RunState[] = Object.values(state.pipeRuns)
    .filter((r) => r.root === root)
    .map((r) => ({ pipe: r.pipe, unit: r.unit, nodes: r.nodes, status: r.status, ...(r.waitingFor ? { waitingFor: r.waitingFor } : {}), ...(r.pausedOn ? { pausedOn: r.pausedOn } : {}) }))
  const covered = (pipe: string, node: string) => runs.some((r) => r.pipe === pipe && r.nodes.includes(node))

  // A conversation file with no run going: the run is waiting on your reply
  for (const name of Object.keys(files)) {
    if (!name.endsWith('.dialogue.md')) continue
    const stem = name.slice(0, -'.dialogue.md'.length)
    const dot = stem.lastIndexOf('.')
    // `<unit>.<pipe>.dialogue.md`, or today's `<node>.dialogue.md` for Dialogue
    const [unit, pipe] = dot > 0 && has(stem.slice(dot + 1)) && tree.nodes.has(stem.slice(0, dot)) ? [stem.slice(0, dot), stem.slice(dot + 1)] : [stem, 'dialogue']
    if (!has(pipe) || !tree.nodes.has(unit) || covered(pipe, unit)) continue
    const live = state.runs[unit]
    if (pipe === 'dialogue' && live?.agent === 'dialogue') continue
    runs.push({ pipe, unit, nodes: [unit], status: 'waiting', waitingFor: 'reply' })
  }
  if (has('dialogue'))
    for (const run of Object.values(state.runs)) {
      if (run.root !== root || run.agent !== 'dialogue' || !tree.nodes.has(run.for) || covered('dialogue', run.for)) continue
      runs.push({ pipe: 'dialogue', unit: run.for, nodes: [run.for], status: run.halt === 'failed' ? 'failed' : 'running' })
    }
  if (has('scope'))
    for (const [target, plan] of Object.entries(state.plans)) {
      if (!tree.nodes.has(target) || (plan.status !== 'scoping' && plan.status !== 'draft')) continue
      const unit = `${target}@scope`
      const nodes = [...tree.nodes.keys()].filter((n) => inRoot(n, target))
      if (runs.some((r) => r.unit === unit)) continue
      const live = state.runs[planId(target)]
      const status = plan.status === 'draft' && !live ? 'waiting' : live?.halt === 'failed' ? 'failed' : 'running'
      runs.push({ pipe: 'scope', unit, nodes, status, ...(status === 'waiting' ? { waitingFor: 'accept' as const } : {}) })
    }
  return runs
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
