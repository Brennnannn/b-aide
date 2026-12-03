import type { EndeavorActivity, EndeavorStage, EndeavorView, NodeSummary, NodeState, ProjectEndeavors, PublishRuleRef, RootSummary, RunView } from '../../shared/api-types'
import { emit } from '../events'
import { commitMessage, commitTree, gitMaybe, lines, revParse, showFile } from '../git'
import { nodeStates } from './states'
import { planAction, planStages, planView } from './scope'
import { planId } from './plan'
import { readState, updateState, type LiveRun } from '../state'
import { fork } from '../worktree'
import { fileName, parentOf, parseTree, renderFile, summaryOf, type EndNode, type Tree } from './format'
import {
  appendTurn,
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
  yourName,
} from './store'

/**
 * What the app reads about endeavors, worked out from files, git and B-aide's state (status is
 * never stored: planning/language.md, Concepts), and creating a root.
 */

const isActing = (run: LiveRun | undefined) => Boolean(run && !run.halt)

/**
 * A node's pill: Dialogue while its Dialogue is open; scoping while a plan covering it is worked
 * on or waits for Build plan, building once approved; otherwise its state.
 */
function activityFor(id: string, state: NodeState, runs: Record<string, LiveRun>, plan?: { stage: EndeavorStage; run?: LiveRun }): EndeavorActivity {
  const run = runs[id]
  const inDialogue = state === 'discussing' || state === 'reopened' || (run?.agent === 'dialogue' && !run.halt)
  if (!inDialogue && plan) {
    return { stage: plan.stage, state, acting: isActing(plan.run), ...(plan.run?.halt ? { halt: plan.run.halt } : {}) }
  }
  return {
    stage: inDialogue ? 'dialogue' : null,
    state,
    acting: isActing(run),
    ...(run?.halt ? { halt: run.halt } : {}),
  }
}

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
    const states = await nodeStates(dir, root, { rootId: root, nodes: new Map([[root, node]]) }, files)
    const worktree = state.worktrees[root]
    roots.push({
      id: root,
      title: node.title,
      summary: summaryOf(node.explanation),
      activity: activityFor(root, states.get(root)!, state.runs, planStages(state, [root]).get(root)),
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

function runView(run: LiveRun | undefined): RunView | null {
  if (!run) return null
  return {
    agent: run.agent,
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
  const states = await nodeStates(dir, root, tree, files)
  const stages = planStages(state, tree.nodes.keys())
  const nodes: NodeSummary[] = [...tree.nodes.values()].map((n) => ({
    id: n.id,
    parentId: parentOf(n.id),
    title: n.title,
    summary: summaryOf(n.explanation),
    activity: activityFor(n.id, states.get(n.id)!, state.runs, stages.get(n.id)),
  }))
  // A scoping run is kept under the plan's ID, and shown on its target's card
  const run = state.runs[id] ?? state.runs[planId(id)]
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
    activity: activityFor(id, states.get(id)!, state.runs, stages.get(id)),
    ancestors,
    nodes,
    dialogue: parseDialogue(files[`${id}.dialogue.md`]),
    run: runView(run),
    queued: run?.queued ?? [],
    ...(id === root && node.publish ? { publish: node.publish } : {}),
    worktree: worktree && endeavorWorktree(dir, root) ? { path: worktree.path, port: worktree.port } : null,
    plan: await planView(dir, id, tree),
    planAction: await planAction(dir, id, { files, tree, states }),
  }
}

/**
 * Sending a draft's first message creates the root (planning/language.md, A new root): its slug
 * from the title, the endeavor branch forked off `complete` with a commit of the root's file
 * (your message as its explanation), the worktree, and your message as the Dialogue's opening
 * turn. It takes the draft's place in the layout. Returns the new root's ID; the caller starts
 * the Dialogue session.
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
  appendTurn(dir, tree, root, { name: await yourName(dir), text: message })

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
