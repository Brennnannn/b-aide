import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { BuildPlan, EndeavorStage, NodeState, PlanAction } from '../../shared/api-types'
import { configDir } from '../config'
import { commitMessage, gitMaybe, lines } from '../git'
import { readState, updateState, type LiveRun, type ProjectState } from '../state'
import { fileOf, layoutFromFiles, parentOf, rootOf, summaryOf, type Tree } from './format'
import {
  changedFields,
  coversEverything,
  globsOverlap,
  globToRegex,
  lineDiff,
  parsePlan,
  plainProse,
  planFileName,
  planId,
  renderOrder,
  taskId,
  waitsFromOrder,
  type PlanDoc,
  type PlanTaskEntry,
  type ReuseEntry,
  type SubmittedPlan,
  type Wait,
} from './plan'
import { buildCommits, nodeStates, treeAt } from './states'
import { commitInEndeavor, completeBranch, endeavorBranch, endeavorWorktree, ENDEAVORS_DIR, loadTree, readRootFiles } from './store'

/**
 * Scoping, as far as code decides it (planning/agents.md, Scoping session: what code computes):
 * whether Plan build is available and why not, the nodes to build, the rule catalog, checking a
 * submitted plan, the Order, the plan on the card, and Build plan. The agent itself (its tools,
 * its first message, its runs) is in `server/agents/scoping.ts`.
 */

// ---- The subtree ----

export const inSubtree = (id: string, target: string) => id === target || id.startsWith(target + '.')
/** One is the other, or above or below it. */
export const related = (a: string, b: string) => inSubtree(a, b) || inSubtree(b, a)

export const subtreeIds = (tree: Tree, target: string) => [...tree.nodes.keys()].filter((id) => inSubtree(id, target))

/** Leaves to build: solved and never built, or stale. */
export const toBuildIds = (tree: Tree, states: Map<string, NodeState>, target: string) =>
  subtreeIds(tree, target).filter((id) => {
    const state = states.get(id)
    return state === 'solved' || state === 'stale'
  })

const designed = (state: NodeState | undefined) => state === 'sectioned' || state === 'solved' || state === 'built' || state === 'stale'

/** Everything known about a root right now: its files, tree and node states. */
export async function rootNow(dir: string, root: string) {
  const files = await readRootFiles(dir, root)
  const { tree } = await loadTree(dir, root)
  const states = await nodeStates(dir, root, tree, files)
  return { files, tree, states }
}
export type RootNow = Awaited<ReturnType<typeof rootNow>>

/** A dependency outside this root, read once per call. */
async function otherRoot(dir: string, root: string, cache: Map<string, RootNow>) {
  let got = cache.get(root)
  if (!got) {
    got = await rootNow(dir, root)
    cache.set(root, got)
  }
  return got
}

/**
 * Whether a node (and, for a sectioned one, everything under it) is built. A node in another
 * root counts as built only once that root has been signed off into `complete` (planning/language.md,
 * Across root endeavors).
 */
async function dependencyBuilt(dir: string, dep: string, here: RootNow, cache: Map<string, RootNow>): Promise<boolean> {
  const sameRoot = rootOf(dep) === here.tree.rootId
  if (sameRoot) return subtreeIds(here.tree, dep).every((id) => here.tree.nodes.get(id)!.children.length > 0 || here.states.get(id) === 'built')
  const other = await otherRoot(dir, rootOf(dep), cache)
  const builds = await buildCommits(dir, await completeBranch(dir))
  return subtreeIds(other.tree, dep).every((id) => other.tree.nodes.get(id)!.children.length > 0 || builds.has(id))
}

/** A node's dependencies, its own and those of its ancestors down from `target` (an ancestor's line covers its whole subtree). */
function dependenciesOf(tree: Tree, id: string, target: string) {
  const deps: { from: string; on: string }[] = []
  for (let at: string | null = id; at && inSubtree(at, target); at = parentOf(at)) for (const on of tree.nodes.get(at)?.dependsOn ?? []) deps.push({ from: at, on })
  return deps
}

// ---- Rules, skills and their tools ----

export type CatalogRule = { name: string; description: string; paths: string[]; tools: string[]; source: 'project' | 'personal' | 'skill'; folder: string }

/** A `SKILL.md`'s frontmatter: `key: value` lines, with `[a, b]` and `- item` lists. */
function frontmatter(text: string): Record<string, string | string[]> {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const out: Record<string, string | string[]> = {}
  if (!match) return out
  let listKey: string | null = null
  for (const line of match[1]!.split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+(.*)$/)
    if (item && listKey) {
      ;(out[listKey] as string[]).push(unquote(item[1]!))
      continue
    }
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (!kv) continue
    const value = kv[2]!.trim()
    if (!value) {
      out[kv[1]!] = []
      listKey = kv[1]!
    } else {
      out[kv[1]!] = value
      listKey = null
    }
  }
  return out
}
const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '')
const asList = (value: string | string[] | undefined): string[] => {
  if (value === undefined) return []
  if (Array.isArray(value)) return value.filter(Boolean)
  const inner = value.replace(/^\[|\]$/g, '')
  return inner.split(',').map(unquote).filter(Boolean)
}

function readRuleFolder(base: string, source: CatalogRule['source']): CatalogRule[] {
  if (!existsSync(base)) return []
  const out: CatalogRule[] = []
  for (const name of readdirSync(base)) {
    const file = path.join(base, name, 'SKILL.md')
    if (!existsSync(file)) continue
    const meta = frontmatter(readFileSync(file, 'utf8'))
    // A skill's servers: from `allowed-tools` (mcp__<server>__…) and any `tools:` key
    const fromAllowed = asList(meta['allowed-tools'] as string | string[] | undefined)
      .flatMap((t) => t.split(/\s+/))
      .map((t) => t.match(/^mcp__([^_]+(?:_[^_]+)*?)__/)?.[1])
      .filter((s): s is string => Boolean(s))
    out.push({
      name,
      description: String(meta.description ?? ''),
      paths: source === 'skill' ? [] : asList(meta.paths),
      tools: [...new Set([...asList(meta.tools), ...(source === 'skill' ? fromAllowed : [])])],
      source,
      folder: path.join(base, name),
    })
  }
  return out
}

/** Rules of one type, the project's winning over your personal ones of the same name. */
export function rulesOfType(worktree: string, type: string): CatalogRule[] {
  const byName = new Map<string, CatalogRule>()
  for (const rule of readRuleFolder(path.join(configDir, 'rules', type), 'personal')) byName.set(rule.name, rule)
  for (const rule of readRuleFolder(path.join(worktree, 'b-aide', 'rules', type), 'project')) byName.set(rule.name, rule)
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * What the scoping session chooses from (planning/rules.md, Build rules): build rules, then the
 * repo's and your skills, each shadowed by a build rule (or an earlier skill) of the same name.
 */
export function catalog(worktree: string) {
  const buildRules = rulesOfType(worktree, 'build')
  const taken = new Set(buildRules.map((r) => r.name))
  const skills: CatalogRule[] = []
  for (const base of [path.join(worktree, '.claude', 'skills'), path.join(homedir(), '.claude', 'skills')]) {
    for (const skill of readRuleFolder(base, 'skill')) {
      if (taken.has(skill.name)) continue
      taken.add(skill.name)
      skills.push(skill)
    }
  }
  return { buildRules, skills, byName: new Map([...buildRules, ...skills].map((r) => [r.name, r])) }
}
export type Catalog = ReturnType<typeof catalog>

const BUILT_IN_TOOLS = new Set(['WebFetch', 'WebSearch', 'Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'NotebookEdit'])

function mcpServers(file: string): Set<string> {
  try {
    return new Set(Object.keys((JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, unknown> }).mcpServers ?? {}))
  } catch {
    return new Set()
  }
}

/**
 * Every scoping and build rule's `tools:` names a server in the project's `.mcp.json` (or, for a
 * personal rule, your user scope in `~/.claude.json`) or a built-in tool (planning/rules.md,
 * Tools). The first that doesn't, as the reason Plan build isn't available.
 */
export function missingTool(worktree: string): string | null {
  const project = mcpServers(path.join(worktree, '.mcp.json'))
  const user = mcpServers(path.join(homedir(), '.claude.json'))
  for (const type of ['scoping', 'build']) {
    for (const rule of rulesOfType(worktree, type)) {
      for (const tool of rule.tools) {
        if (BUILT_IN_TOOLS.has(tool) || project.has(tool) || (rule.source === 'personal' && user.has(tool))) continue
        return `The ${type} rule ${rule.name} names the tool ${tool}, which isn't a server in .mcp.json${rule.source === 'personal' ? ' or your user scope' : ''} or a built-in tool.`
      }
    }
  }
  return null
}

/** The build rules a task's files bring: those whose `paths` overlap them. */
export function rulesFromFiles(cat: Catalog, files: string[], repoFiles: string[]) {
  return cat.buildRules.filter((rule) => rule.paths.some((p) => files.some((f) => globsOverlap(f, p, repoFiles)))).map((r) => r.name)
}

export async function repoFiles(worktree: string) {
  return lines(await gitMaybe(worktree, ['ls-files']))
}

// ---- Plans on disk and in state ----

const planRel = (id: string) => `${ENDEAVORS_DIR}/${rootOf(id)}/${planFileName(id)}`

/** The plan file for a target: from the endeavor worktree, where drafts are; `null` when there's none. */
export async function readPlan(dir: string, id: string): Promise<PlanDoc | null> {
  const worktree = endeavorWorktree(dir, rootOf(id))
  const text = worktree
    ? existsSync(path.join(worktree, planRel(id)))
      ? readFileSync(path.join(worktree, planRel(id)), 'utf8')
      : null
    : await gitMaybe(dir, ['show', `${endeavorBranch(rootOf(id))}:${planRel(id)}`])
  return text ? parsePlan(text) : null
}

export function planPath(dir: string, id: string) {
  const worktree = endeavorWorktree(dir, rootOf(id))
  if (!worktree) throw new Error(`${rootOf(id)} has no endeavor worktree.`)
  return { file: path.join(worktree, planRel(id)), rel: planRel(id), worktree }
}

/** The plans that hold a node: being scoped, waiting for Build plan, or approved and not yet built. */
function busyPlans(state: ProjectState, id: string) {
  return Object.entries(state.plans).filter(([target, rec]) => rec.status !== 'cancelled' && related(target, id))
}

/** The highest task number an approved plan for this target used, so a new plan never reuses a task's branch. */
export async function highestUsed(dir: string, id: string) {
  const prefix = `${planId(id)}.`
  const numbers = Object.keys(readState(dir).tasks)
    .filter((t) => t.startsWith(prefix))
    .map((t) => Number(t.slice(prefix.length)))
  for (const branch of lines(await gitMaybe(dir, ['for-each-ref', '--format=%(refname:short)', `refs/heads/b-aide/${prefix}`]))) numbers.push(Number(branch.split('.').pop()))
  return Math.max(0, ...numbers.filter(Number.isFinite))
}

// ---- What changed since a plan's base ----

export type AnswerChange = { id: string; title: string; text: string }

/** Per node in the subtree, the Answer's diff since `base`, new nodes and removed ones included. */
export async function answerChanges(dir: string, tree: Tree, target: string, base: string): Promise<AnswerChange[]> {
  if (!base) return []
  const then = await treeAt(dir, tree.rootId, base)
  const out: AnswerChange[] = []
  for (const id of new Set([...subtreeIds(tree, target), ...subtreeIds(then, target)])) {
    const now = tree.nodes.get(id)
    const before = then.nodes.get(id)
    const a = before?.answer?.trim() ?? null
    const b = now?.answer?.trim() ?? null
    if (a === b) continue
    const title = now?.title ?? before?.title ?? id
    if (!now) out.push({ id, title, text: 'Removed from the design.' })
    else if (a === null) out.push({ id, title, text: `New Answer:\n\n${b ?? ''}` })
    else if (b === null) out.push({ id, title, text: 'Its Answer was removed (it has Sections now, or is being discussed).' })
    else out.push({ id, title, text: `\`\`\`diff\n${lineDiff(a, b)}\n\`\`\`` })
  }
  return out
}

/** Whether a waiting draft no longer matches the design: Answers changed, or the nodes to build differ. */
async function draftStale(dir: string, tree: Tree, states: Map<string, NodeState>, id: string, doc: PlanDoc) {
  const changes = await answerChanges(dir, tree, id, doc.base)
  const planned = new Set(doc.tasks.flatMap((t) => t.nodes.map((n) => n.id)))
  const toBuild = toBuildIds(tree, states, id)
  const nodesDiffer = toBuild.length !== planned.size || toBuild.some((n) => !planned.has(n))
  return { stale: changes.length > 0 || nodesDiffer, changes }
}

// ---- Plan build and Build plan: available, or why not ----

type Check = { ok: true; revises: boolean; prompt?: string } | { ok: false; reason: string; quiet?: boolean }

/** The design checks both buttons share: the subtree fully designed, every outside dependency solved. */
async function designReady(dir: string, here: RootNow, id: string): Promise<string | null> {
  const { tree, states } = here
  for (const n of subtreeIds(tree, id)) {
    const state = states.get(n)
    if (!designed(state)) return `Blocked: ${tree.nodes.get(n)!.title} is ${state}.`
  }
  const cache = new Map<string, RootNow>()
  for (const n of subtreeIds(tree, id)) {
    for (const dep of tree.nodes.get(n)!.dependsOn) {
      if (inSubtree(dep, id)) continue
      const other = rootOf(dep) === tree.rootId ? here : await otherRoot(dir, rootOf(dep), cache)
      if (!other.tree.nodes.has(dep)) return `Blocked: ${tree.nodes.get(n)!.title} depends on ${dep}, which doesn't exist.`
      for (const m of subtreeIds(other.tree, dep)) {
        const state = other.states.get(m)
        if (!designed(state)) return `Blocked: ${other.tree.nodes.get(m)!.title} is ${state}.`
      }
    }
  }
  return null
}

/** Plan build (planning/agents.md, Before it starts): available only when code finds every condition. */
export async function planBuildCheck(dir: string, id: string, here?: RootNow): Promise<Check> {
  const root = rootOf(id)
  here ??= await rootNow(dir, root)
  const { tree, states } = here
  const node = tree.nodes.get(id)
  if (!node) return { ok: false, reason: `No node ${id}.` }
  const worktree = endeavorWorktree(dir, root)
  if (!worktree) return { ok: false, reason: `${root} has no endeavor worktree.` }
  const state = readState(dir)

  const design = await designReady(dir, here, id)
  if (design) return { ok: false, reason: design }

  let revises = false
  let prompt: string | undefined
  for (const [target, rec] of busyPlans(state, id)) {
    const title = tree.nodes.get(target)?.title ?? target
    if (target === id && rec.status === 'draft') {
      const doc = await readPlan(dir, id)
      const drift = doc ? await draftStale(dir, tree, states, id, doc) : { stale: true, changes: [] }
      if (!drift.stale) return { ok: false, reason: 'A plan waits for Build plan.', quiet: true }
      revises = true
      prompt = drift.changes.length ? `Answers changed: ${drift.changes.map((c) => c.title).join(', ')}.` : 'The nodes to build changed.'
      continue
    }
    if (rec.status === 'scoping') return { ok: false, reason: target === id ? 'It’s being scoped.' : `${title} is being scoped. Press Plan build again once its plan is built.`, quiet: target === id }
    if (rec.status === 'draft') return { ok: false, reason: `${title} has a plan waiting for Build plan.` }
    return { ok: false, reason: `${title}'s build is queued or running. Press Plan build again once it's built.`, quiet: target === id }
  }
  const own = state.plans[id]
  if (own?.status === 'cancelled' && (await readPlan(dir, id))) {
    revises = true
    const doc = (await readPlan(dir, id))!
    const changes = await answerChanges(dir, tree, id, doc.base)
    prompt = changes.length ? `Answers changed: ${changes.map((c) => c.title).join(', ')}.` : 'Revised after the build was cancelled.'
  }

  if (!toBuildIds(tree, states, id).length) return { ok: false, reason: `Everything in ${node.title} is built.`, quiet: true }
  const tool = missingTool(worktree)
  if (tool) return { ok: false, reason: tool }
  return { ok: true, revises, ...(prompt ? { prompt } : {}) }
}

/** Build plan: a waiting draft, the design still ready, and the draft still matching it. */
export async function buildPlanCheck(dir: string, id: string, here?: RootNow): Promise<Check> {
  here ??= await rootNow(dir, rootOf(id))
  const rec = readState(dir).plans[id]
  if (rec?.status !== 'draft') return { ok: false, reason: 'There’s no plan waiting for Build plan.' }
  if (readState(dir).runs[planId(id)] && !readState(dir).runs[planId(id)]!.halt) return { ok: false, reason: 'The plan is being revised.' }
  const design = await designReady(dir, here, id)
  if (design) return { ok: false, reason: design }
  const doc = await readPlan(dir, id)
  if (!doc) return { ok: false, reason: 'The plan file is missing.' }
  if ((await draftStale(dir, here.tree, here.states, id, doc)).stale) return { ok: false, reason: 'The design changed since this plan. Press Plan build to revise it.' }
  return { ok: true, revises: false }
}

/** What the card offers for scoping: Plan build, Build plan, or why neither; `null` when nothing's worth saying. */
export async function planAction(dir: string, id: string, here: RootNow): Promise<PlanAction | null> {
  const state = here.states.get(id)
  if (!state || state === 'open' || state === 'discussing' || state === 'reopened') return null
  const run = readState(dir).runs[planId(id)]
  if (run) return null
  const build = await buildPlanCheck(dir, id, here)
  if (build.ok) return { kind: 'build-plan' }
  const plan = await planBuildCheck(dir, id, here)
  if (plan.ok) return { kind: 'plan-build', revises: plan.revises }
  return plan.quiet ? null : { kind: 'blocked', reason: plan.reason }
}

// ---- Checking a submitted plan ----

export type PlanContext = {
  id: string
  tree: Tree
  states: Map<string, NodeState>
  worktree: string
  catalog: Catalog
  repoFiles: string[]
  /** The task number before the first: positions are numbered after it. */
  start: number
  here: RootNow
  dir: string
}

const isStringList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string')
const cleanPath = (p: string) => p.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '')
const unique = <T>(items: T[], key: (t: T) => string = String) => items.filter((item, i) => items.findIndex((other) => key(other) === key(item)) === i)
const outsideRepo = (p: string) => /^([a-zA-Z]:|\/|~)/.test(p) || path.posix.normalize(p).startsWith('..')

/**
 * Checks `submit_plan`'s arguments (planning/agents.md, Scoping session: tools): shape errors
 * (Claude Code doesn't check calls against the schema) and meaning errors together, every one at
 * once, each naming the task and field. Slips with one possible reading are fixed silently: a
 * leading `./`, a duplicate, a rule the task's files bring anyway. Returns the problems and, when
 * there are none, the tasks as the file holds them.
 */
export async function checkPlan(args: Record<string, unknown>, ctx: PlanContext): Promise<{ problems: string[]; tasks: PlanTaskEntry[]; approach: string; response?: string; order: string[] }> {
  const problems: string[] = []
  const say = (p: string) => problems.push(p)
  for (const key of Object.keys(args)) if (!['approach', 'tasks', 'response'].includes(key)) say(`submit_plan: ${key} isn't a parameter.`)
  if (args.approach === undefined) say('submit_plan: approach is missing. Say in one to three sentences how you split the work and why.')
  else if (typeof args.approach !== 'string') say('submit_plan: approach should be a string.')
  else if (!args.approach.trim()) say('approach is empty. Say in one to three sentences how you split the work and why.')
  if (args.response !== undefined && typeof args.response !== 'string') say('submit_plan: response should be a string.')
  if (args.tasks === undefined) say('submit_plan: tasks is missing. List the tasks.')
  else if (!Array.isArray(args.tasks) || !args.tasks.length) say('submit_plan: tasks should be a list of at least one task.')
  const raw = Array.isArray(args.tasks) ? (args.tasks as unknown[]) : []
  const count = raw.length

  type Clean = { nodes: string[]; after: number[]; files: string[]; rules: string[]; goal: string; reuse: ReuseEntry[]; done: string }
  const tasks: Clean[] = raw.map((value, i) => {
    const p = i + 1
    const t = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
    if (t !== value) say(`submit_plan: tasks[${p}] should be an object with nodes, files, goal and done.`)
    const at = `submit_plan: tasks[${p}]`
    for (const key of Object.keys(t)) if (!['nodes', 'after', 'files', 'rules', 'goal', 'reuse', 'done'].includes(key)) say(`${at}.${key} isn't a parameter.`)
    const required = (key: string, what: string) => {
      if (t[key] === undefined) say(`${at}.${key} is missing. ${what}`)
    }
    required('nodes', 'List the IDs of the nodes this task builds.')
    required('files', 'List the files and globs the task works in.')
    required('goal', 'Say how the task fits the plan.')
    required('done', 'Say what to check before submitting the task.')
    if (t.nodes !== undefined && (!isStringList(t.nodes) || !(t.nodes as string[]).length)) say(`${at}.nodes should be a list of at least one node ID.`)
    if (t.files !== undefined && (!isStringList(t.files) || !(t.files as string[]).length)) say(`${at}.files should be a list of at least one file or glob.`)
    if (t.rules !== undefined && !isStringList(t.rules)) say(`${at}.rules should be a list of rule or skill names.`)
    if (t.after !== undefined && (!Array.isArray(t.after) || t.after.some((n) => typeof n !== 'number' || !Number.isInteger(n)))) say(`${at}.after should be a list of task positions, like [1].`)
    for (const key of ['goal', 'done']) if (t[key] !== undefined && typeof t[key] !== 'string') say(`${at}.${key} should be a string.`)
    const reuse: ReuseEntry[] = []
    if (t.reuse !== undefined) {
      if (!Array.isArray(t.reuse)) say(`${at}.reuse should be a list of {path, use} entries.`)
      else
        (t.reuse as unknown[]).forEach((entry, j) => {
          const e = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
          for (const key of Object.keys(e)) if (key !== 'path' && key !== 'use') say(`${at}.reuse[${j + 1}].${key} isn't a parameter.`)
          if (typeof e.path !== 'string') say(`${at}.reuse[${j + 1}].path ${e.path === undefined ? 'is missing' : 'should be a string'}.`)
          if (typeof e.use !== 'string') say(`${at}.reuse[${j + 1}].use ${e.use === undefined ? 'is missing. Say what to use from it and for what' : 'should be a string'}.`)
          if (typeof e.path === 'string' && typeof e.use === 'string') reuse.push({ path: cleanPath(e.path), use: plainProse(e.use) })
        })
    }
    return {
      nodes: isStringList(t.nodes) ? unique((t.nodes as string[]).map((s) => s.trim())) : [],
      after: Array.isArray(t.after) ? unique((t.after as unknown[]).filter((n): n is number => typeof n === 'number' && Number.isInteger(n))) : [],
      files: isStringList(t.files) ? unique((t.files as string[]).map(cleanPath).filter(Boolean)) : [],
      rules: isStringList(t.rules) ? unique((t.rules as string[]).map((s) => s.trim()).filter(Boolean)) : [],
      goal: typeof t.goal === 'string' ? plainProse(t.goal) : '',
      reuse: unique(reuse, (r) => r.path),
      done: typeof t.done === 'string' ? plainProse(t.done) : '',
    }
  })

  const { tree, states, id } = ctx
  const toBuild = toBuildIds(tree, states, id)
  const title = (n: string) => tree.nodes.get(n)?.title ?? n

  // Nodes: in the subtree, to build, each in exactly one task
  const where = new Map<string, number[]>()
  tasks.forEach((task, i) => {
    const p = i + 1
    for (const n of task.nodes) {
      if (!tree.nodes.has(n) || !inSubtree(n, id)) say(`Task ${p}: no node ${n} in this subtree.`)
      else if (states.get(n) === 'built') say(`${n} (${title(n)}) is built and current, so it isn't work. Remove it from task ${p}; if task ${p} uses its code, name that in reuse.`)
      else if (tree.nodes.get(n)!.children.length) say(`${n} (${title(n)}) has Sections, so it isn't built itself. Put the nodes under it in tasks instead of it.`)
      else where.set(n, [...(where.get(n) ?? []), p])
    }
  })
  for (const n of toBuild) {
    const in_ = where.get(n) ?? []
    if (!in_.length) say(`${n} (${title(n)}) is to build but in no task. Add it to a task.`)
    else if (in_.length > 1) say(`${n} is in tasks ${in_.slice(0, -1).join(', ')} and ${in_.at(-1)}. Put it in one.`)
  }

  // after, rules, files, reuse, text
  const available = `Build rules: ${ctx.catalog.buildRules.map((r) => r.name).join(', ') || 'none'}. Skills: ${ctx.catalog.skills.map((r) => r.name).join(', ') || 'none'}.`
  tasks.forEach((task, i) => {
    const p = i + 1
    for (const a of task.after) {
      if (a === p) say(`Task ${p}, after: a task can't wait for itself.`)
      else if (a < 1 || a > count) say(`Task ${p}, after: there's no task ${a}; the plan has ${count} task${count === 1 ? '' : 's'}.`)
    }
    for (const rule of task.rules) if (!ctx.catalog.byName.has(rule)) say(`Task ${p}, rules: no build rule or skill "${rule}". ${available}`)
    for (const file of task.files) {
      if (outsideRepo(file)) say(`Task ${p}, files: "${file}" is outside the repository.`)
      else if (!globToRegex(file)) say(`Task ${p}, files: "${file}" isn't a valid pattern.`)
      else if (coversEverything(file)) say(`Task ${p}, files: "${file}" covers every file, so this task would run alone and load every rule. Name the folders it works in.`)
    }
    for (const entry of task.reuse) {
      if (outsideRepo(entry.path) || !existsSync(path.join(ctx.worktree, entry.path))) say(`Task ${p}, reuse: ${entry.path} doesn't exist.`)
      if (!entry.use) say(`Task ${p}, reuse: the entry for ${entry.path} has no use. Say what to use from it and for what.`)
    }
    if (typeof (raw[i] as Record<string, unknown> | undefined)?.goal === 'string' && !task.goal) say(`Task ${p}: goal is empty.`)
    if (typeof (raw[i] as Record<string, unknown> | undefined)?.done === 'string' && !task.done) say(`Task ${p}: done is empty.`)
  })

  // Edges: dependencies between tasks' nodes, and after; then cycles
  const edges = new Map<number, { on: number; why: string; how: string }[]>()
  const addEdge = (from: number, on: number, why: string, how: string) => {
    const list = edges.get(from) ?? []
    if (!list.some((e) => e.on === on && e.why === why)) list.push({ on, why, how })
    edges.set(from, list)
  }
  const outside: Map<number, string[]> = new Map()
  const cache = new Map<string, RootNow>()
  for (const [i, task] of tasks.entries()) {
    for (const n of task.nodes) {
      if (!tree.nodes.has(n)) continue
      for (const dep of dependenciesOf(tree, n, id)) {
        if (inSubtree(dep.on, id)) {
          for (const [j, other] of tasks.entries()) {
            if (j === i || !other.nodes.some((m) => inSubtree(m, dep.on))) continue
            const onTitle = title(other.nodes.find((m) => inSubtree(m, dep.on))!)
            addEdge(i + 1, j + 1, `${title(dep.from)} depends on ${title(dep.on)}`, `task ${i + 1} builds ${title(n)}, which depends on ${onTitle} in task ${j + 1}`)
          }
        } else if (!(await dependencyBuilt(ctx.dir, dep.on, ctx.here, cache))) {
          const depTitle = rootOf(dep.on) === tree.rootId ? title(dep.on) : ((await otherRoot(ctx.dir, rootOf(dep.on), cache)).tree.nodes.get(dep.on)?.title ?? dep.on)
          outside.set(i + 1, unique([...(outside.get(i + 1) ?? []), depTitle]))
        }
      }
    }
    for (const a of task.after) if (a >= 1 && a <= count && a !== i + 1) addEdge(i + 1, a, `the plan puts it after task ${a}`, `task ${i + 1}'s after names task ${a}`)
  }
  const cycle = findCycle(count, edges)
  if (cycle) {
    const steps = cycle.map((from, k) => edges.get(from)!.find((e) => e.on === cycle[(k + 1) % cycle.length])!.how)
    const names = cycle.map(String)
    say(
      cycle.length === 2
        ? `Tasks ${names[0]} and ${names[1]} wait on each other: ${steps[0]}, and ${steps[1]}.`
        : `Tasks ${names.slice(0, -1).join(', ')} and ${names.at(-1)} wait on each other in a circle: ${steps.join('; ')}.`,
    )
  }
  if (problems.length) return { problems, tasks: [], approach: '', order: [] }

  // The file's tasks: numbers, titles, rules (files bring some), tools from the rules
  const entries: PlanTaskEntry[] = tasks.map((task, i) => {
    const rules = unique([...task.rules, ...rulesFromFiles(ctx.catalog, task.files, ctx.repoFiles)])
    return {
      n: ctx.start + i + 1,
      id: taskId(id, ctx.start + i + 1),
      nodes: task.nodes.map((n) => ({ id: n, title: title(n) })),
      files: task.files,
      rules,
      tools: unique(rules.flatMap((r) => ctx.catalog.byName.get(r)?.tools ?? [])),
      after: task.after.map((a) => ctx.start + a),
      goal: task.goal,
      reuse: task.reuse,
      done: task.done,
    }
  })

  // Order: dependencies and after, then shared files (the later task waits) where nothing orders the pair yet
  const waits = new Map<number, Wait[]>()
  const reach = (from: number, to: number): boolean => {
    const seen = new Set<number>()
    const stack = [from]
    while (stack.length) {
      const at = stack.pop()!
      if (at === to) return true
      if (seen.has(at)) continue
      seen.add(at)
      for (const e of edges.get(at) ?? []) stack.push(e.on)
    }
    return false
  }
  for (let later = 2; later <= count; later++) {
    for (let earlier = 1; earlier < later; earlier++) {
      if (reach(later, earlier) || reach(earlier, later)) continue
      const shared = entries[later - 1]!.files.filter((f) => entries[earlier - 1]!.files.some((g) => globsOverlap(f, g, ctx.repoFiles)))
      if (shared.length) addEdge(later, earlier, `both work in ${shared.map((f) => `\`${f}\``).join(', ')}`, '')
    }
  }
  for (const [from, list] of edges) {
    const byOn = new Map<number, string[]>()
    for (const e of list) byOn.set(e.on, unique([...(byOn.get(e.on) ?? []), e.why]))
    waits.set(
      ctx.start + from,
      [...byOn].map(([on, why]) => ({ on: ctx.start + on, why: why.join('; ') })),
    )
  }
  for (const [from, titles] of outside) for (const t of titles) waits.set(ctx.start + from, [...(waits.get(ctx.start + from) ?? []), { outside: t }])
  const order = renderOrder(entries, waits)

  return { problems: [], tasks: entries, approach: plainProse(String(args.approach)), ...(typeof args.response === 'string' && args.response.trim() ? { response: plainProse(args.response) } : {}), order }
}

/** A cycle in the task graph (positions), as the positions around it, or `null`. */
function findCycle(count: number, edges: Map<number, { on: number }[]>): number[] | null {
  const color = new Map<number, number>()
  const stack: number[] = []
  const visit = (n: number): number[] | null => {
    color.set(n, 1)
    stack.push(n)
    for (const e of edges.get(n) ?? []) {
      if (color.get(e.on) === 1) return stack.slice(stack.indexOf(e.on))
      if (!color.get(e.on)) {
        const found = visit(e.on)
        if (found) return found
      }
    }
    stack.pop()
    color.set(n, 2)
    return null
  }
  for (let n = 1; n <= count; n++) {
    if (color.get(n)) continue
    const found = visit(n)
    if (found) return found
  }
  return null
}

/**
 * A plan file back in `submit_plan`'s shape, for a revision (planning/agents.md, the plan file):
 * tasks by position, `after` as positions, without the rules its files bring and without tools,
 * so the session sees what it chose. Nodes built since drop out, and tasks left empty with them.
 */
export function asSubmitted(doc: PlanDoc, cat: Catalog, files: string[], stillToBuild: Set<string>): { plan: SubmittedPlan; builtSince: PlanTaskEntry[] } {
  const builtSince = doc.tasks.filter((t) => t.nodes.every((n) => !stillToBuild.has(n.id)))
  const kept = doc.tasks.filter((t) => !builtSince.includes(t))
  const position = new Map(kept.map((t, i) => [t.n, i + 1]))
  return {
    builtSince,
    plan: {
      approach: doc.approach,
      tasks: kept.map((t) => {
        const brought = new Set(rulesFromFiles(cat, t.files, files))
        const rules = t.rules.filter((r) => !brought.has(r))
        const after = t.after.map((n) => position.get(n)).filter((n): n is number => n !== undefined)
        return {
          nodes: t.nodes.filter((n) => stillToBuild.has(n.id)).map((n) => n.id),
          ...(after.length ? { after } : {}),
          files: t.files,
          ...(rules.length ? { rules } : {}),
          goal: t.goal,
          ...(t.reuse.length ? { reuse: t.reuse } : {}),
          done: t.done,
        }
      }),
    },
  }
}

// ---- Code changed since the plan ----

/**
 * The files changed on the endeavor branch since `base` (`b-aide/` left out: the Answer diffs
 * cover it), each marked mechanically: in a task's files or reuse (by position), or no task, and
 * which task or node changed it, from the commit trailers. Marked files first, all of them;
 * unmarked ones up to 25, the full list written to `fullListFile`.
 */
export async function codeChanges(worktree: string, base: string, tasks: SubmittedPlan['tasks'], fullListFile: string, writeFull: (file: string, text: string) => void) {
  if (!base) return ''
  const changed = lines(await gitMaybe(worktree, ['diff', '--name-only', `${base}..HEAD`, '--', '.', ':(exclude)b-aide/']))
  if (!changed.length) return ''
  const marked: string[] = []
  const unmarked: string[] = []
  for (const file of changed) {
    const marks: string[] = []
    tasks.forEach((task, i) => {
      if (task.files.some((g) => globToRegex(g)?.test(file))) marks.push(`in task ${i + 1}'s files`)
      if ((task.reuse ?? []).some((r) => file === r.path || file.startsWith(r.path.replace(/\/$/, '') + '/'))) marks.push(`in task ${i + 1}'s reuse`)
    })
    const bodies = (await gitMaybe(worktree, ['log', '--format=%B%x1e', `${base}..HEAD`, '--', file])) ?? ''
    const by = new Set<string>()
    for (const body of bodies.split('\x1e')) {
      const task = body.match(/^B-aide-Task: (\S+)$/m)?.[1]
      const nodes = [...body.matchAll(/^B-aide-Node: (\S+)$/gm)].map((m) => m[1]!)
      if (task) by.add(`${task}${nodes.length ? ` (${nodes.join(', ')})` : ''}`)
      else if (/^B-aide-Hand-Edit/m.test(body)) by.add('a hand edit')
    }
    const line = `${file}: ${marks.length ? marks.join(', ') : 'no task'}${by.size ? `; changed by ${[...by].join(', ')}` : ''}`
    ;(marks.length ? marked : unmarked).push(line)
  }
  const out = [...marked, ...unmarked.slice(0, 25)]
  if (unmarked.length > 25) {
    writeFull(fullListFile, [...marked, ...unmarked].join('\n') + '\n')
    out.push(`… and ${unmarked.length - 25} other files. The full list is in ${fullListFile}.`)
  }
  return out.join('\n')
}

// ---- The plan on the card ----

/** A plan as the card shows it: the file, its latest round's changes per task, and each task's runtime. */
export async function planView(dir: string, id: string, tree: Tree): Promise<BuildPlan | null> {
  const rec = readState(dir).plans[id]
  // A cancelled plan isn't shown: it waits, unseen, as the earlier plan the next Plan build revises
  if (!rec || rec.status === 'cancelled') return null
  const doc = await readPlan(dir, id)
  if (!doc) return null
  const state = readState(dir)
  const latest = rec.status === 'approved' ? undefined : doc.rounds.at(-1)
  const changed = latest ? changedFields(latest.changes) : new Map<number, string[]>()
  const waits = waitsFromOrder(doc.order)
  return {
    id: planId(id),
    title: doc.title,
    goal: doc.goal,
    approach: doc.approach,
    order: doc.order,
    tasks: doc.tasks.map((t) => ({
      id: t.id,
      n: t.n,
      builds: t.nodes.map((n) => ({ id: n.id, title: tree.nodes.get(n.id)?.title ?? n.title })),
      files: t.files,
      rules: t.rules,
      tools: t.tools,
      ...(t.after.length ? { after: t.after } : {}),
      goal: t.goal,
      reuse: t.reuse,
      done: t.done,
      ...(changed.get(t.n) ? { changed: changed.get(t.n) } : {}),
      ...(state.tasks[t.id] ? { run: { status: 'waiting' as const, ...(waits.get(t.n) ? { waitingFor: waits.get(t.n)!.join(', ') } : {}) } } : {}),
    })),
    versions: doc.rounds.map((r) => ({
      from: r.from,
      to: r.to,
      ...(r.feedback ? { feedback: r.feedback.text } : {}),
      ...(r.prompt ? { prompt: r.prompt } : {}),
      ...(r.response ? { response: r.response } : {}),
      changes: r.changes,
    })),
  }
}

/** The stage plans put nodes in: scoping while a plan is worked on or waits, building once approved. */
export function planStages(state: ProjectState, ids: Iterable<string>): Map<string, { stage: EndeavorStage; run?: LiveRun }> {
  const out = new Map<string, { stage: EndeavorStage; run?: LiveRun }>()
  const plans = Object.entries(state.plans).filter(([, rec]) => rec.status !== 'cancelled')
  for (const id of ids) {
    for (const [target, rec] of plans) {
      if (!inSubtree(id, target)) continue
      out.set(id, { stage: rec.status === 'approved' ? 'building' : 'scoping', run: state.runs[planId(target)] })
    }
  }
  return out
}

// ---- Build plan ----

/** The node file the plan's parent link points at. */
export function nodeFileFor(files: Record<string, string>, id: string) {
  return `${fileOf(layoutFromFiles(Object.keys(files)), id)}.md`
}
export const summaryFor = (tree: Tree, id: string) => summaryOf(tree.nodes.get(id)?.explanation ?? '')

/**
 * Build plan (planning/agents.md, What only you decide): one commit of the approved plan,
 * Versions block included, on the endeavor branch; its tasks recorded as queued for the build stage.
 */
export async function approvePlan(dir: string, id: string, agent: string | undefined) {
  const here = await rootNow(dir, rootOf(id))
  const check = await buildPlanCheck(dir, id, here)
  if (!check.ok) throw new Error(check.reason)
  const doc = (await readPlan(dir, id))!
  const { rel } = planPath(dir, id)
  const commit = await commitInEndeavor(dir, rootOf(id), [rel], commitMessage(`Build plan: ${doc.title}`, { trailers: [], ...(agent ? { agent } : {}) }))
  if (!commit) throw new Error('The plan file had nothing to commit.')
  const queuedAt = new Date().toISOString()
  updateState(dir, (state) => {
    state.plans[id] = { status: 'approved', commit }
    for (const task of doc.tasks) state.tasks[task.id] = { id: task.id, plan: id, root: rootOf(id), status: 'queued', queuedAt }
  })
  return commit
}

