import type { EndeavorView, NodeSummary, PipeRunView, ProjectEndeavors, PublishRuleRef, RootSummary, RunView } from '../../shared/api-types'
import { emit } from '../events'
import { commitMessage, commitTree, gitMaybe, lines, revParse, showFile } from '../git'
import { conversationOf, rootPipeline } from './states'
import { planAction, planView, rootNow } from './scope'
import { planId } from './plan'
import { readState, runKey, updateState, type LiveRun } from '../state'
import { fork } from '../worktree'
import { fileName, parentOf, parseTree, renderFile, summaryOf, type EndNode, type Tree } from './format'
import {
  completeBranch,
  endeavorBranch,
  endeavorWorktree,
  ENDEAVORS_DIR,
  listRoots,
  loadTree,
  parseDialogue,
  readLayout,
  readRootFiles,
  slugFor,
  writeLayout,
} from './store'

/**
 * What the app reads about endeavors, worked out from files, git and B-aide's state (status is
 * never stored: planning/language.md, Concepts), and creating a root.
 */

const isActing = (run: LiveRun | undefined) => Boolean(run && !run.halt)

/** The publish rules on `complete`, by name and description (planning/rules.md, Publish rules). */
export async function publishRules(dir: string): Promise<PublishRuleRef[]> {
  const complete = await completeBranch(dir)
  const names = lines(await gitMaybe(dir, ['ls-tree', '--name-only', `${complete}:b-aide/rules/publish`]))
  const rules: PublishRuleRef[] = []
  for (const name of names) {
    const text = (await showFile(dir, complete, `b-aide/rules/publish/${name}/SKILL.md`)) ?? ''
    rules.push({ name, description: text.match(/^description:\s*(.*)$/m)?.[1]?.trim() ?? '' })
  }
  return rules
}

/** Everything the project's sidebar shows. */
export async function projectEndeavors(dir: string): Promise<ProjectEndeavors> {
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
    publishRules: await publishRules(dir),
  }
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
  // The run the card acts on: what its strip shows going, waiting on you, failed or paused, earliest pipe first
  const name = (pipe: string) => pipeline.snapshot?.pipes.find((p) => p.id === pipe)?.name ?? pipe
  const segments = pipeline.state?.strips.get(id)?.segments ?? []
  const order = ['waiting', 'running', 'failed', 'paused'] as const
  const active = order.map((st) => segments.find((s) => s.state === st && s.unit && !(st === 'waiting' && s.waitingFor === 'start'))).find(Boolean)
  let pipeRun: PipeRunView | null = null
  if (active?.unit) {
    const record = state.pipeRuns[runKey(active.pipe, active.unit)]
    const procedure = record?.procedure
    const escalated = record?.escalated ?? []
    pipeRun = {
      pipe: active.pipe,
      unit: active.unit,
      // A mechanical pipe's record always holds its procedure; an agent's holds one only from its exit
      kind: procedure?.at === 'pipe' ? 'mechanical' : 'agent',
      status: active.state as PipeRunView['status'],
      ...(active.state === 'waiting' ? { waitingFor: active.waitingFor === 'accept' || active.waitingFor === 'continue' ? active.waitingFor : 'reply' } : {}),
      ...(active.pausedOn ? { pausedOn: active.pausedOn } : {}),
      ...(record?.offer && active.waitingFor === 'accept' ? { offer: { summary: record.offer.summary, commit: record.offer.commit } } : {}),
      ...(procedure ? { procedure: { at: procedure.at, rules: procedure.rules, notMatched: procedure.notMatched } } : {}),
      ...(escalated.length ? { escalated } : {}),
      ...(record?.problem ? { problem: record.problem } : {}),
    }
  }
  // A scoping run is kept under the plan's ID, and shown on its target's card
  const run = pipeRun ? state.runs[runKey(pipeRun.pipe, pipeRun.unit)] : (state.runs[id] ?? state.runs[planId(id)])
  const has = (pipe: string) => Boolean(pipeline.snapshot?.pipes.some((p) => p.id === pipe))
  const conversations = Object.keys(files)
    .map((file) => ({ file, found: conversationOf(file, tree, has) }))
    .filter((c) => c.found && c.found.unit.split('@')[0] === id)
    .map((c) => ({ pipe: c.found!.pipe, unit: c.found!.unit, turns: parseDialogue(files[c.file]) ?? [] }))
    .sort((a, b) => (pipeline.snapshot?.pipes.findIndex((p) => p.id === a.pipe) ?? 0) - (pipeline.snapshot?.pipes.findIndex((p) => p.id === b.pipe) ?? 0))
  const ancestors: EndeavorView['ancestors'] = []
  for (let at = parentOf(id); at; at = parentOf(at)) ancestors.unshift({ id: at, title: tree.nodes.get(at)?.title ?? at })
  const worktree = state.worktrees[root]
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
    ...(id === root && node.publish ? { publish: node.publish } : {}),
    worktree: worktree && endeavorWorktree(dir, root) ? { path: worktree.path, port: worktree.port } : null,
    // Today's scoping (until chunk 6) only where the root's pipeline has a `scope` pipe
    plan: has('scope') ? await planView(dir, id, tree) : null,
    planAction: has('scope') ? await planAction(dir, id, await rootNow(dir, root)) : null,
  }
}

/**
 * Sending a draft's first message creates the root (planning/language.md, A new root): its slug
 * from the title, the endeavor branch forked off `complete` with a commit of the root's file
 * (your message as its explanation), and the worktree. It takes the draft's place in the layout.
 * Returns the new root's ID; the caller starts its first pipe with your message. (Broken until
 * chunk 8 of planning/pipeline-build.md: it still asks for a publish rule and names no pipeline.)
 */
export async function createRoot(dir: string, draft: { id?: string; title: string; publish: string; parent: string | null }, message: string): Promise<string> {
  const title = draft.title.trim()
  if (!title) throw new Error('A new endeavor needs a title.')
  if (!draft.publish) throw new Error('Pick how it publishes first.')
  const rules = await publishRules(dir)
  if (!rules.some((r) => r.name === draft.publish)) throw new Error(`No publish rule named ${draft.publish} on the complete branch.`)

  const complete = await completeBranch(dir)
  const tip = await revParse(dir, complete)
  if (!tip) throw new Error(`${complete} has no commits.`)
  const root = await slugFor(dir, title)
  const node: EndNode = { id: root, title, explanation: message.trim(), dependsOn: [], answer: null, children: [], publish: draft.publish }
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

/** The tree with its parse problems, for code that changes it. */
export async function treeFor(dir: string, root: string) {
  return loadTree(dir, root)
}
