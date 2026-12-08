import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DEFAULT_MODEL } from '../../shared/settings'
import { agenticRulesFor } from '../../shared/pipeline'
import { pipeRunSettings } from '../pipeline/catalog'
import { emit } from '../events'
import { git } from '../git'
import { readState, updateState } from '../state'
import { parentOf, rootOf, summaryOf, type Tree } from '../endeavors/format'
import {
  answerChanges,
  approvePlan,
  asSubmitted,
  catalog,
  checkPlan,
  codeChanges,
  highestUsed,
  inSubtree,
  nodeFileFor,
  planBuildCheck,
  planPath,
  readPlan,
  repoFiles,
  rootNow,
  subtreeIds,
  summaryFor,
  toBuildIds,
  type RootNow,
} from '../endeavors/scope'
import { lineDiff, planChanges, planId, renderPlan, versionOf, type PlanDoc, type PlanRound } from '../endeavors/plan'
import { buildCommits, filesFromBuilds, stateBranch, treeAt } from '../endeavors/legacy-states'
import { endeavorWorktree, notePending, yourName } from '../endeavors/store'
import { breadcrumbTool, reopenTool, statusLine } from './legacy-tools'
import { runFolderFor } from './launch'
import { fill, templateParts } from './prompts'
import { agentName, clearRun, isRunning, onQueued, queueMessage, runAgent, stopRun, ToolError, type AgentJob, type ToolDef } from './sessions'

/**
 * The scoping session (planning/agents.md, Scoping session): turns a fully designed subtree into
 * a build plan. It reads with Read, Grep and Glob, and its only ways out are `breadcrumb`,
 * `reopen` (which cancels the build) and `submit_plan`, which code checks and renders into
 * `<id>.build.md`, uncommitted until you press Build plan. Feedback brings it back to revise,
 * warm or fresh, through the one path.
 */

// ---- The case file ----

const level = (depth: number) => '#'.repeat(Math.min(6, Math.max(1, depth)))
const fileList = (files: string[]) => (files.length ? files.map((f) => `\`${f}\``).join(', ') : 'none')

/** The target's ancestors, root first: title and explanation. */
function ancestorsText(tree: Tree, id: string) {
  const out: string[] = []
  for (let at = parentOf(id); at; at = parentOf(at)) {
    const node = tree.nodes.get(at)
    if (node) out.unshift(`## ${node.title} {#${at}}\n${node.explanation.trim()}`)
  }
  return out.join('\n\n') || '(It is the root.)'
}

/**
 * The subtree as one tree (planning/agents.md, The brief's case file): everything known about a
 * node under its heading. Sectioned: explanation. To build (new): status, Depends on, explanation,
 * Answer. Stale: status, Depends on, files from its earlier build, explanation, the Answer's diff
 * since its build. Built: status, summary, files from its build. Outside dependencies inline.
 */
async function subtreeText(dir: string, here: RootNow, id: string) {
  const { tree, states } = here
  const rev = await stateBranch(dir, tree.rootId)
  const builds = await buildCommits(dir, rev)
  const cache = new Map<string, RootNow>()
  const out: string[] = []
  const depLine = async (dep: string) => {
    if (inSubtree(dep, id)) return `- [${tree.nodes.get(dep)?.title ?? dep}](${dep}): inside this subtree`
    const sameRoot = rootOf(dep) === tree.rootId
    let other = sameRoot ? here : cache.get(rootOf(dep))
    if (!other) cache.set(rootOf(dep), (other = await rootNow(dir, rootOf(dep))))
    const title = other.tree.nodes.get(dep)?.title ?? dep
    const leaves = subtreeIds(other.tree, dep).filter((n) => !other!.tree.nodes.get(n)!.children.length)
    const built = leaves.length > 0 && leaves.every((n) => other!.states.get(n) === 'built')
    if (!built) return `- [${title}](${dep}): outside this subtree, not built yet`
    const files = [...new Set((await Promise.all(leaves.map((n) => filesFromBuilds(dir, sameRoot ? rev : rev, n)))).flat())].sort()
    return `- [${title}](${dep}): outside this subtree, built; files from its build: ${fileList(files)}`
  }
  const walk = async (n: string, depth: number) => {
    const node = tree.nodes.get(n)!
    const state = states.get(n)
    const parts = [`${level(depth)} ${node.title} {#${n}}`]
    const deps = node.dependsOn.length ? `Depends on:\n${(await Promise.all(node.dependsOn.map(depLine))).join('\n')}` : ''
    if (node.children.length) {
      if (node.explanation.trim()) parts.push(node.explanation.trim())
      if (deps) parts.push(deps)
    } else if (state === 'built') {
      parts.push(`Status: built`, summaryOf(node.explanation), `Files from its build: ${fileList(await filesFromBuilds(dir, rev, n))}`)
      if (deps) parts.push(deps)
    } else if (state === 'stale') {
      const then = (await treeAt(dir, tree.rootId, builds.get(n)!)).nodes.get(n)?.answer?.trim() ?? ''
      parts.push(`Status: ${statusLine(state)}`)
      if (deps) parts.push(deps)
      parts.push(`Files from its earlier build: ${fileList(await filesFromBuilds(dir, rev, n))}`)
      if (node.explanation.trim()) parts.push(node.explanation.trim())
      parts.push(`Answer changes since its build:\n\`\`\`diff\n${lineDiff(then, node.answer?.trim() ?? '')}\n\`\`\``)
    } else {
      parts.push(`Status: ${statusLine(state)}`)
      if (deps) parts.push(deps)
      if (node.explanation.trim()) parts.push(node.explanation.trim())
      parts.push(`Answer:\n${node.answer?.trim() || '(empty)'}`)
    }
    out.push(parts.join('\n\n'))
    for (const child of node.children) await walk(child, depth + 1)
  }
  await walk(id, 1)
  return out.join('\n\n')
}

/** Replaces the inside of `<tag …>…</tag>` in a template part; drops the block when `content` is empty. */
function tagged(part: string, tag: string, content: string, values: Record<string, string> = {}) {
  const re = new RegExp(`\\n*(<${tag}\\b[^>]*>)[\\s\\S]*?</${tag}>`)
  return part.replace(re, (_all, open: string) => (content.trim() ? `\n\n${fill(open, values)}\n${content.trim()}\n</${tag}>` : '')).trim()
}

function catalogParts(worktree: string, part: string) {
  const cat = catalog(worktree)
  const rules = cat.buildRules.map((r) => `- ${r.name}: ${r.description}${r.paths.length ? ` paths: ${r.paths.join(', ')}` : ''}${r.tools.length ? `${r.paths.length ? ';' : ''} tools: ${r.tools.join(', ')}` : ''}`)
  const skills = cat.skills.map((r) => `- ${r.name}: ${r.description}${r.tools.length ? ` tools: ${r.tools.join(', ')}` : ''}`)
  return tagged(tagged(part, 'build_rules', rules.join('\n') || '(This project has no build rules.)'), 'skills', skills.join('\n'))
}

/** Earlier rounds as feedback then response, for a fresh revision. */
const roundsText = (rounds: PlanRound[]) =>
  rounds
    .filter((r) => r.feedback || r.response)
    .map((r) => [r.feedback ? `**${r.feedback.name}:** ${r.feedback.text}` : r.prompt, r.response ? `**Claude:** ${r.response}` : ''].filter(Boolean).join('\n\n'))
    .join('\n\n')

// ---- The tools ----

const REUSE = {
  type: 'array',
  description: 'Existing code the task should use.',
  items: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'A file or folder that exists now, relative to the repository root.' },
      use: { type: 'string', description: 'What to use from it and for what, naming functions, components or types.' },
    },
    required: ['path', 'use'],
  },
}

function submitPlanTool(): ToolDef {
  return {
    name: 'submit_plan',
    description:
      'Submits the build plan. B-aide checks the whole plan and returns every problem at once; fix them and submit the whole plan again. On success B-aide writes the plan file for the user to approve.',
    inputSchema: {
      type: 'object',
      properties: {
        approach: { type: 'string', description: 'One to three sentences for the user: how you split the work and why.' },
        tasks: {
          type: 'array',
          minItems: 1,
          description: 'The tasks, in a sensible reading order. Other fields refer to a task by its position, starting at 1.',
          items: {
            type: 'object',
            properties: {
              nodes: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'IDs of the nodes this task builds. Every node marked to build goes in exactly one task.' },
              after: {
                type: 'array',
                items: { type: 'integer' },
                description: 'Positions of tasks this one waits for, beyond what its nodes’ dependencies already require: when the code shows it needs something another task creates.',
              },
              files: {
                type: 'array',
                minItems: 1,
                items: { type: 'string' },
                description: 'Files and glob patterns, relative to the repository root, that this task will create or edit. As narrow as you can name them.',
              },
              rules: { type: 'array', items: { type: 'string' }, description: 'Names of build rules and skills that fit this task beyond those its files bring.' },
              goal: {
                type: 'string',
                description:
                  'How this task fits the plan: what it takes from earlier tasks and what later tasks will use from it, such as a function name or a data shape. The Answers say what to build, so leave that to them. If nearby code should be left alone, say so here.',
              },
              reuse: REUSE,
              done: { type: 'string', description: 'What to check before submitting the task: observable results, including what later tasks rely on.' },
            },
            required: ['nodes', 'files', 'goal', 'done'],
          },
        },
        response: { type: 'string', description: 'Only when revising after feedback: what you changed in reply and, for any point you didn’t follow, why. B-aide shows it under the feedback.' },
      },
      required: ['approach', 'tasks'],
    },
    run: async (s, args) => {
      if (s.turn.reopened) throw new ToolError('This build was cancelled by reopen, so there’s no plan to submit. End your turn.')
      if (s.turn.submitted) throw new ToolError('The plan is already submitted. End your turn.')
      const id = s.for.replace(/\.build$/, '')
      const worktree = s.cwd
      const here = await rootNow(s.dir, rootOf(id))
      const cat = catalog(worktree)
      const files = await repoFiles(worktree)
      const result = await checkPlan(args, { id, tree: here.tree, states: here.states, worktree, catalog: cat, repoFiles: files, start: await highestUsed(s.dir, id), here, dir: s.dir })
      if (result.problems.length) {
        const n = result.problems.length
        throw new ToolError(`The plan has ${n} problem${n === 1 ? '' : 's'}; fix ${n === 1 ? 'it' : 'them'} and submit the whole plan again:\n${result.problems.map((p, i) => `${i + 1}. ${p}`).join('\n')}`)
      }

      // The new version: earlier rounds kept, this round appended when it revises one
      const earlier = await readPlan(s.dir, id)
      const record = readState(s.dir).plans[id]
      const node = here.tree.nodes.get(id)!
      const doc: PlanDoc = {
        id,
        base: record?.pendingBase ?? (await git(worktree, ['rev-parse', 'HEAD'])),
        title: node.title,
        nodeFile: nodeFileFor(here.files, id),
        goal: summaryFor(here.tree, id),
        approach: result.approach,
        order: result.order,
        tasks: result.tasks,
        rounds: earlier?.rounds ?? [],
      }
      if (earlier) {
        const feedback = record?.feedback ?? []
        const round: PlanRound = {
          from: versionOf(earlier),
          to: versionOf(earlier) + 1,
          ...(feedback.length ? { feedback: { name: feedback[0]!.name, text: feedback.map((f) => f.text).join('\n\n') } } : { prompt: record?.prompt ?? 'Revised.' }),
          ...(result.response ? { response: result.response } : {}),
          changes: planChanges(earlier.tasks, result.tasks),
        }
        doc.rounds = [...earlier.rounds, round]
      }
      const { file, rel } = planPath(s.dir, id)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, renderPlan(doc))
      notePending(s.dir, worktree, [rel], true)
      updateState(s.dir, (state) => {
        state.plans[id] = { status: 'draft' }
      })
      s.turn.submitted = true
      emit({ type: 'endeavor', project: s.dir, root: s.root })
      return 'Plan submitted. End your turn.'
    },
  }
}

const scopingTools = (): ToolDef[] => [
  breadcrumbTool(),
  reopenTool(
    (id) => `Reopened ${id}; this build is cancelled. Reopen any other nodes you've found, then end your turn.`,
    (s) => void (s.turn.reopened = true),
  ),
  submitPlanTool(),
]

// ---- The job ----

/**
 * The scoping job for a target (planning/agents.md, Scoping session: first message): fresh, the
 * header, breadcrumb, subtree and rule catalog, plus the earlier plan and what's new on a
 * revision; resumed, only what's new. The instruction comes last.
 */
async function scopingJob(dir: string, id: string): Promise<AgentJob> {
  const root = rootOf(id)
  const worktree = endeavorWorktree(dir, root)
  if (!worktree) throw new Error(`${root} has no endeavor worktree.`)
  // Until chunk 6 runs Scope as a pipe: the project's `scope` pipe supplies its model, effort, turns and rules
  const pipe = await pipeRunSettings(dir, 'scope', { model: DEFAULT_MODEL, effort: 'high', maxTurns: { base: 10, perNode: 3, cap: 60 } })
  const here = await rootNow(dir, root)
  const node = here.tree.nodes.get(id)
  if (!node) throw new Error(`No node ${id}.`)
  const turns = pipe.maxTurns
  const nodes = toBuildIds(here.tree, here.states, id).length
  const maxTurns = Math.min(turns.cap, turns.base + turns.perNode * nodes)

  /** What's new for a revision: the parts of section 4. `full` adds the earlier plan and earlier rounds (a fresh session). */
  const whatsNew = async (sessionId: string, full: boolean) => {
    const parts = templateParts('scoping.first-message')
    const record = readState(dir).plans[id]
    const earlier = await readPlan(dir, id)
    const now = await rootNow(dir, root)
    const cat = catalog(worktree)
    const files = await repoFiles(worktree)
    const stillToBuild = new Set(toBuildIds(now.tree, now.states, id))
    const feedback = record?.feedback ?? []
    const name = feedback[0]?.name ?? (await yourName(dir))
    const thisRound = feedback.map((f) => `**${f.name}:** ${f.text}`).join('\n\n')
    if (!earlier) {
      if (!thisRound) return ''
      let part = tagged(parts['4'] ?? '', 'feedback', thisRound)
      for (const tag of ['earlier_plan', 'built_since', 'answer_changes', 'code_changes']) part = tagged(part, tag, '')
      return part
    }
    const { plan, builtSince } = asSubmitted(earlier, cat, files, stillToBuild)
    const answers = await answerChanges(dir, now.tree, id, earlier.base)
    const listFile = path.join(runFolderFor(sessionId), 'changed-files.txt')
    const code = await codeChanges(worktree, earlier.base, plan.tasks, listFile, (f, text) => {
      mkdirSync(path.dirname(f), { recursive: true })
      writeFileSync(f, text)
    })
    let part = parts['4'] ?? ''
    part = tagged(part, 'earlier_plan', full ? JSON.stringify(plan, null, 2) : '')
    part = tagged(part, 'built_since', builtSince.map((t) => `Task ${earlier.tasks.indexOf(t) + 1} (${t.id}): its nodes are built and no longer to build.`).join('\n'))
    part = tagged(part, 'feedback', [full ? roundsText(earlier.rounds) : '', thisRound].filter(Boolean).join('\n\n'), { name })
    part = tagged(part, 'answer_changes', answers.map((a) => `## ${a.title} {#${a.id}}\n${a.text}`).join('\n\n'))
    part = tagged(part, 'code_changes', code, { commit: earlier.base })
    return part
  }

  /** The commit this brief is assembled from, kept until submit_plan writes it as `base:`. */
  const noteBase = async () => {
    const base = await git(worktree, ['rev-parse', 'HEAD'])
    updateState(dir, (state) => {
      const rec = state.plans[id]
      if (rec) rec.pendingBase = base
    })
  }

  return {
    dir,
    agent: 'scoping',
    for: planId(id),
    root,
    cwd: worktree,
    rules: agenticRulesFor('scope', pipe.catalog),
    model: pipe.model,
    effort: pipe.effort,
    builtInTools: ['Read', 'Grep', 'Glob'],
    claudeMd: false,
    maxTurns,
    tools: scopingTools(),
    fresh: async (sessionId) => {
      await noteBase()
      const parts = templateParts('scoping.first-message')
      const now = await rootNow(dir, root)
      const values = { title: node.title, id, worktree_path: worktree, ancestors: ancestorsText(now.tree, id), subtree: await subtreeText(dir, now, id) }
      const revise = Boolean(await readPlan(dir, id))
      const out = [fill(parts['1'] ?? '', values), fill(parts['2'] ?? '', values), catalogParts(worktree, parts['3'] ?? '')]
      const news = await whatsNew(sessionId, true)
      if (news) out.push(news)
      out.push((revise ? parts['5b'] : parts['5a']) ?? '')
      return out.filter(Boolean).join('\n\n')
    },
    resumed: async (sessionId) => {
      await noteBase()
      const parts = templateParts('scoping.first-message')
      return [await whatsNew(sessionId, false), parts['5b'] ?? ''].filter(Boolean).join('\n\n')
    },
    onEnd: async (end, session) => {
      const submitted = Boolean(session.turn.submitted)
      const reopened = Boolean(session.turn.reopened)
      const hasPlan = Boolean(await readPlan(dir, id))
      updateState(dir, (state) => {
        const rec = state.plans[id]
        if (!rec || submitted) return
        if (reopened) {
          // The build is cancelled; a draft on disk stays as the earlier plan the next Plan build revises
          if (hasPlan) state.plans[id] = { status: 'cancelled', ...(rec.feedback ? { feedback: rec.feedback } : {}) }
          else delete state.plans[id]
        } else if (end.outcome === 'stopped') {
          if (hasPlan) state.plans[id] = { status: 'draft' }
          else delete state.plans[id]
        } else if (end.outcome === 'success') {
          // It ended its turn without submitting: a failed run, for Retry
          state.runs[planId(id)] = {
            sessionId: session.id,
            agent: 'scoping',
            for: planId(id),
            root,
            startedAt: new Date().toISOString(),
            calls: 0,
            turns: end.turns,
            maxTurns,
            contextTokens: 0,
            costUsd: 0,
            halt: 'failed',
            failure: { reason: 'crash', detail: 'it ended its turn without submitting a plan', output: end.text || end.tail },
            queued: [],
          }
        }
      })
      emit({ type: 'endeavor', project: dir, root })
    },
  }
}

// ---- What you press ----

/** Plan build: starts the scoping session, revising the earlier plan when one never finished building. */
export async function planBuild(dir: string, id: string) {
  const check = await planBuildCheck(dir, id)
  if (!check.ok) throw new Error(check.reason)
  updateState(dir, (state) => {
    const rec = state.plans[id]
    state.plans[id] = { status: 'scoping', ...(rec?.feedback ? { feedback: rec.feedback } : {}), ...(check.revises && check.prompt ? { prompt: check.prompt } : {}) }
  })
  clearRun(dir, planId(id))
  await runAgent(await scopingJob(dir, id), check.revises ? 'auto' : 'fresh')
}

/** Whether your message on this node's card is feedback on its plan rather than Dialogue. */
export function messageIsFeedback(dir: string, id: string) {
  const rec = readState(dir).plans[id]
  return rec?.status === 'draft' || rec?.status === 'scoping'
}

/**
 * Feedback on a plan (planning/agents.md, Revising a plan): brings the scoping session back to
 * revise, warm or fresh. While it's running, the message waits and goes when it ends.
 */
export async function planFeedback(dir: string, id: string, text: string) {
  const message = text.trim()
  if (!message) throw new Error('Write your feedback first.')
  if (isRunning(dir, planId(id))) {
    queueMessage(dir, planId(id), message)
    emit({ type: 'endeavor', project: dir, root: rootOf(id) })
    return
  }
  const name = await yourName(dir)
  updateState(dir, (state) => {
    const rec = state.plans[id] ?? { status: 'draft' }
    state.plans[id] = { status: 'scoping', feedback: [...(rec.feedback ?? []), { name, text: message }] }
  })
  clearRun(dir, planId(id))
  await runAgent(await scopingJob(dir, id))
}

onQueued('scoping', async (job, messages) => {
  const id = job.for.replace(/\.build$/, '')
  updateState(job.dir, (s) => {
    const run = s.runs[job.for]
    if (run) run.queued = []
  })
  const rec = readState(job.dir).plans[id]
  if (rec?.status !== 'draft') {
    // No plan to revise (it was cancelled): keep the words for the next Plan build
    const name = await yourName(job.dir)
    updateState(job.dir, (s) => {
      const r = s.plans[id]
      if (r) r.feedback = [...(r.feedback ?? []), ...messages.map((text) => ({ name, text }))]
    })
    return
  }
  await planFeedback(job.dir, id, messages.join('\n\n'))
})

/** Build plan: commits the approved plan and queues its tasks for the build stage. */
export async function buildPlan(dir: string, id: string) {
  const sessionId = readState(dir).dialogueSessions[`scoping:${planId(id)}`]
  const model = sessionId ? readState(dir).sessions[sessionId]?.model : undefined
  await approvePlan(dir, id, model ? agentName(model) : undefined)
  emit({ type: 'endeavor', project: dir, root: rootOf(id) })
}

/** Whether a node's card's Stop and Retry are for its scoping run. */
export const hasScopingRun = (dir: string, id: string) => Boolean(readState(dir).runs[planId(id)])

export async function scopingRetry(dir: string, id: string) {
  clearRun(dir, planId(id))
  updateState(dir, (state) => {
    const rec = state.plans[id]
    if (rec) rec.status = 'scoping'
  })
  await runAgent(await scopingJob(dir, id), 'retry', 'Your last run stopped before you submitted the plan. Carry on: submit the whole plan with submit_plan.')
}

export const scopingStop = (dir: string, id: string) => stopRun(dir, planId(id))
