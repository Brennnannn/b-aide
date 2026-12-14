import { libraryPipelinesFor } from '../library/copy'
import type { EndeavorView, NodeSummary, PipelineRef, PipeRunView, ProjectEndeavors, RootSummary, RunView } from '../../shared/api-types'
import { emit } from '../events'
import { commitMessage, commitTree, gitMaybe, lines, revParse, showFile } from '../git'
import { conversationOf, rootPipeline } from './states'
import { readCatalog } from '../pipeline/catalog'
import { signOffReport } from '../pipeline/sign-off'
import { autoStart } from '../pipeline/runner'
import { SIGN_OFF } from '../../shared/pipeline'
import { readState, runKey, updateState, type LiveRun } from '../state'
import { fork } from '../worktree'
import { artifactFileName, fileName, parentOf, parseTree, renderFile, rootOf, summaryOf, type EndNode, type Tree } from './format'
import { cardRun, consolidatedUnit, runElsewhere, unitTop, type PipelineSnapshot } from '../../shared/node-state'
import { pipeLooks } from '../pipes/store'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  completeBranch,
  endeavorBranch,
  endeavorWorktree,
  ENDEAVORS_DIR,
  listRoots,
  parseDialogue,
  readLayout,
  readRootFiles,
  slugFor,
  unitWorktree,
  writeLayout,
} from './store'

/**
 * What the app reads about endeavors, worked out from files, git and B-aide's state (status is
 * never stored: planning/language.md, Concepts), and creating a root.
 */

const isActing = (run: LiveRun | undefined) => Boolean(run && !run.halt)

/** The project's pipelines on `complete`, for the new-root picker: the default first, any with Save-check errors marked. */
export async function pipelineRefs(dir: string): Promise<PipelineRef[]> {
  const catalog = await readCatalog(dir)
  return catalog.pipelines
    .map((p) => {
      const problem = catalog.problems.find((x) => x.level === 'error' && x.place.kind === 'pipeline' && x.place.id === p.id)
      return { id: p.id, name: p.name, default: p.default, ...(problem ? { problem: problem.message } : {}) }
    })
    .sort((x, y) => Number(y.default) - Number(x.default) || x.name.localeCompare(y.name))
}

/** Projects whose automatic pipes were started since B-aide started: once each, on first read. */
const woken = new Set<string>()

/** Everything the project's sidebar shows. */
export async function projectEndeavors(dir: string): Promise<ProjectEndeavors> {
  const problem = await completeProblem(dir)
  if (problem) throw Object.assign(new Error(problem), { status: 409 })
  // Pipes that start automatically and whose wait is met start once B-aide is up, not only after a landing (chunk 8)
  if (!woken.has(dir)) {
    woken.add(dir)
    void (async () => {
      for (const root of await listRoots(dir)) await autoStart(dir, root).catch((error: unknown) => console.error(`Couldn't start ${root}'s pipes`, error))
    })().catch((error: unknown) => console.error('Starting automatic pipes', error))
  }
  const state = readState(dir)
  const roots: RootSummary[] = []
  for (const root of await listRoots(dir)) {
    const files = await readRootFiles(dir, root)
    const { tree } = parseTree(root, files)
    const node = tree.nodes.get(root)
    if (!node) continue
    const pipeline = await rootPipeline(dir, root, tree, files)
    const worktree = state.worktrees[root]
    roots.push({
      id: root,
      title: node.title,
      summary: summaryOf(node.explanation),
      pill: pipeline.state?.pill ?? null,
      pipeNames: Object.fromEntries((pipeline.snapshot?.pipes ?? []).map((p) => [p.id, p.name])),
      acting: Object.values(state.runs).some((r) => r.root === root && isActing(r)) || Object.values(state.pipeRuns).some((r) => r.root === root && r.status === 'running'),
      worktree: worktree && endeavorWorktree(dir, root) ? { path: worktree.path, port: worktree.port } : null,
    })
  }
  return {
    layout: await readLayout(dir),
    roots,
    drafts: state.drafts.map((d) => ({ ...d, kind: 'draft' as const })),
    pipelines: await pipelineRefs(dir),
    libraryPipelines: await libraryPipelinesFor(dir).catch(() => []),
  }
}

/**
 * Why a project has no `complete` branch to read, in words for its page, or `null` when it has
 * one: the folder is gone, isn't a git repository, or the branch doesn't exist or has no commits.
 */
async function completeProblem(dir: string): Promise<string | null> {
  const name = path.basename(dir)
  if (!existsSync(dir)) return `${name}'s folder is gone (${dir}). Remove it in Settings > Projects, or put it back.`
  if ((await gitMaybe(dir, ['rev-parse', '--git-dir'])) === null) return `${name} isn't a git repository, so it has no complete branch. Set it up again in Settings > Projects.`
  let branch: string
  try {
    branch = await completeBranch(dir)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  if (!(await revParse(dir, branch))) return `No complete branch: ${branch} doesn't exist in ${name} or has no commits. Pick one in Settings > Projects.`
  return null
}

function runView(run: LiveRun | undefined, agent?: string): RunView | null {
  if (!run) return null
  return {
    agent: agent ?? run.agent,
    startedAt: run.startedAt,
    stats: { calls: run.calls, contextTokens: run.contextTokens, costUsd: run.costUsd, turns: run.turns, maxTurns: run.maxTurns, ...(run.resumesAt ? { resumesAt: run.resumesAt } : {}) },
    ...(run.halt ? { halt: run.halt } : {}),
    ...(run.failure ? { failure: run.failure } : {}),
  }
}

/** Everything the work pane shows for one endeavor; `null` when there's no such node. */
export async function endeavorView(dir: string, id: string): Promise<EndeavorView | null> {
  const root = id.split('.')[0]!
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const node = tree.nodes.get(id)
  if (!node) return null
  const state = readState(dir)
  const pipeline = await rootPipeline(dir, root, tree, files)
  const nodes: NodeSummary[] = [...tree.nodes.values()].map((n) => ({
    id: n.id,
    parentId: parentOf(n.id),
    title: n.title,
    summary: summaryOf(n.explanation),
    strip: pipeline.state?.strips.get(n.id) ?? null,
  }))
  // The run the card acts on: one on a unit whose top is this node (a consolidated unit's too), waiting on you first
  const name = (pipe: string) => pipeline.snapshot?.pipes.find((p) => p.id === pipe)?.name ?? pipe
  const active = pipeline.state ? cardRun(pipeline.state, id) : undefined
  const away = pipeline.state ? runElsewhere(pipeline.state, id) : undefined
  let pipeRun: PipeRunView | null = null
  if (active?.unit) {
    const record = state.pipeRuns[runKey(active.pipe, active.unit)]
    const procedure = record?.procedure
    const escalated = record?.escalated ?? []
    pipeRun = {
      pipe: active.pipe,
      unit: active.unit,
      // A mechanical pipe's record always holds its procedure; an agent's holds one only from its exit
      kind: active.pipe === SIGN_OFF ? 'sign-off' : procedure?.at === 'pipe' ? 'mechanical' : 'agent',
      status: active.state as PipeRunView['status'],
      ...(active.state === 'waiting' ? { waitingFor: active.waitingFor === 'accept' || active.waitingFor === 'continue' ? active.waitingFor : 'reply' } : {}),
      ...(active.pausedOn ? { pausedOn: active.pausedOn } : {}),
      ...(record?.offer && active.waitingFor === 'accept' ? { offer: { summary: record.offer.summary, commit: record.offer.commit } } : {}),
      ...(procedure ? { procedure: { at: procedure.at, rules: procedure.rules, notMatched: procedure.notMatched } } : {}),
      ...(escalated.length ? { escalated } : {}),
      ...(record?.problem ? { problem: record.problem } : {}),
    }
  }
  const run = pipeRun ? state.runs[runKey(pipeRun.pipe, pipeRun.unit)] : undefined
  const has = (pipe: string) => Boolean(pipeline.snapshot?.pipes.some((p) => p.id === pipe))
  const conversations = Object.keys(files)
    .map((file) => ({ file, found: conversationOf(file, tree, has) }))
    .filter((c) => c.found && c.found.unit.split('@')[0] === id)
    .map((c) => ({ pipe: c.found!.pipe, unit: c.found!.unit, turns: parseDialogue(files[c.file]) ?? [] }))
    .sort((a, b) => (pipeline.snapshot?.pipes.findIndex((p) => p.id === a.pipe) ?? 0) - (pipeline.snapshot?.pipes.findIndex((p) => p.id === b.pipe) ?? 0))
  const ancestors: EndeavorView['ancestors'] = []
  for (let at = parentOf(id); at; at = parentOf(at)) ancestors.unshift({ id: at, title: tree.nodes.get(at)?.title ?? at })
  const worktree = state.worktrees[root]
  const signedOff = !(await revParse(dir, endeavorBranch(root)))
  return {
    id,
    root,
    title: node.title,
    explanation: node.explanation,
    answer: node.answer,
    dependsOn: node.dependsOn.map((dep) => ({ id: dep, title: tree.nodes.get(dep)?.title ?? dep })),
    pipeline: pipeline.snapshot,
    ...(pipeline.problem ? { pipelineProblem: pipeline.problem } : {}),
    strip: pipeline.state?.strips.get(id) ?? null,
    pill: pipeline.state?.pill ?? null,
    starts: (pipeline.state?.starts ?? []).filter((s) => s.nodes.includes(id)),
    ancestors,
    nodes,
    conversations,
    pipeRun,
    run: runView(run, pipeRun ? name(pipeRun.pipe) : undefined),
    queued: run?.queued ?? [],
    worktree: worktree && endeavorWorktree(dir, root) ? { path: worktree.path, port: worktree.port } : null,
    artifacts: await unitArtifacts(dir, id, pipeline.snapshot),
    ...(id === root ? { signOff: signedOff ? null : await signOffReport(dir, root, { tree, pipes: pipeline.snapshot?.pipes ?? [] }), signedOff } : {}),
    ...(id === root && signedOff
      ? { markable: Object.values(state.pipeRuns).filter((r) => r.root === root && r.status === 'aborted').map((r) => ({ pipe: r.pipe, pipeName: name(r.pipe) })) }
      : {}),
    elsewhere:
      away?.unit && pipeline.state
        ? {
            pipe: away.pipe,
            pipeName: name(away.pipe),
            unit: away.unit,
            top: unitTop(away.unit),
            topTitle: tree.nodes.get(unitTop(away.unit))?.title ?? unitTop(away.unit),
            label: pipeline.state.strips.get(id)?.label ?? '',
          }
        : null,
    suggestions: state.suggestions.filter((g) => rootOf(g.unit) === root && unitTop(g.unit) === id && (g.state === 'open' || g.state === 'accepted')),
    ruleChanges: Object.fromEntries(
      Object.values(state.ruleChanges)
        .filter((c) => c.started?.kind === 'escalation' && c.started.node === id && c.rule)
        .map((c) => [c.rule!, c.id]),
    ),
    pipeChange: Object.values(state.pipeChanges).find((c) => c.started?.kind === 'escalation' && c.started.node === id)?.id ?? null,
    pipeLooks: await pipeLooks(dir),
  }
}

/**
 * The artifacts of consolidated units started on this node: each sub-tree or root pipe's
 * `<id>.<pipe>.md`, from the unit's own worktree while one is there (written, or offered, but not
 * landed), else from the endeavor branch.
 */
async function unitArtifacts(dir: string, id: string, snapshot: PipelineSnapshot | null): Promise<EndeavorView['artifacts']> {
  const root = id.split('.')[0]!
  const out: EndeavorView['artifacts'] = []
  for (const pipe of snapshot?.pipes ?? []) {
    if (pipe.appliesTo !== 'sub-tree' && pipe.appliesTo !== 'root') continue
    const unit = consolidatedUnit(id, pipe.id)
    const rel = `${ENDEAVORS_DIR}/${root}/${artifactFileName(unit)}`
    // A redo's own worktree beside a paused thrower holds the artifact being revised
    const own = unitWorktree(dir, `${unit}+${pipe.id}`) ?? unitWorktree(dir, unit)
    const landed = await showFile(dir, endeavorBranch(root), rel)
    const working = own && existsSync(path.join(own, rel)) ? readFileSync(path.join(own, rel), 'utf8') : null
    const text = working ?? landed
    if (text !== null) out.push({ pipe: pipe.id, pipeName: pipe.name, unit, text, pending: working !== null && working !== landed })
  }
  return out
}

/**
 * Sending a draft's first message creates the root (planning/language.md, A new root): its slug
 * from the title, the endeavor branch forked off `complete` with a commit of the root's file
 * (your message as its explanation), and the worktree. It takes the draft's place in the layout.
 * Returns the new root's ID; the caller starts its first pipe with your message. The root names
 * the pipeline you picked (`pipeline:` in its frontmatter); the endeavor branch's copy of that
 * pipeline's file is its snapshot.
 */
export async function createRoot(dir: string, draft: { id?: string; title: string; pipeline: string; parent: string | null }, message: string): Promise<string> {
  const title = draft.title.trim()
  if (!title) throw new Error('A new endeavor needs a title.')
  if (!draft.pipeline) throw new Error('Pick a pipeline first.')
  const picked = (await pipelineRefs(dir)).find((p) => p.id === draft.pipeline)
  if (!picked) throw new Error(`No pipeline ${draft.pipeline} on the complete branch.`)
  if (picked.problem) throw new Error(`${picked.name} has errors, so it can't run: ${picked.problem}`)

  const complete = await completeBranch(dir)
  const tip = await revParse(dir, complete)
  if (!tip) throw new Error(`${complete} has no commits.`)
  const root = await slugFor(dir, title)
  const node: EndNode = { id: root, title, explanation: message.trim(), dependsOn: [], answer: null, children: [], pipeline: draft.pipeline }
  const tree: Tree = { rootId: root, nodes: new Map([[root, node]]) }
  const file = `${ENDEAVORS_DIR}/${root}/${fileName(root)}`
  const first = await commitTree(dir, tip, [{ path: file, content: renderFile(tree, new Set([root]), root) }], commitMessage(`Start ${title}`))
  if (!first) throw new Error('Could not write the new endeavor.')

  await fork(dir, root, endeavorBranch(root), first, complete, () => emit({ type: 'endeavor', project: dir, root }))

  const layout = await readLayout(dir)
  await writeLayout(dir, [...layout.filter((e) => e.id !== root), { id: root, parent: draft.parent, kind: 'endeavor' }])
  if (draft.id) updateState(dir, (state) => void (state.drafts = state.drafts.filter((d) => d.id !== draft.id)))
  emit({ type: 'project', project: dir })
  return root
}
