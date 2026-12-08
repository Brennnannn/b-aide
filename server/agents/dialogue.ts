import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import type { DialogueTurn } from '../../shared/api-types'
import { DEFAULT_MODEL } from '../../shared/settings'
import { agenticRulesFor } from '../../shared/pipeline'
import { pipeRunSettings } from '../pipeline/catalog'
import { emit } from '../events'
import { commitMessage, gitMaybe, lines, showFile } from '../git'
import { readState, updateState } from '../state'
import { depthOf, parentOf, rootOf, summaryOf, type EndNode, type Tree } from '../endeavors/format'
import {
  appendTurn,
  commitInEndeavor,
  dialoguePath,
  endeavorBranch,
  endeavorWorktree,
  ENDEAVORS_DIR,
  loadTree,
  parseDialogue,
  readRootFiles,
  writeTree,
  yourName,
} from '../endeavors/store'
import { legacyStates, type LegacyState } from '../endeavors/legacy-states'
import { fill, templateParts } from './prompts'
import { agentName, clearRun, isRunning, onQueued, queueMessage, runAgent, ToolError, type AgentJob, type LiveSession, type ToolDef } from './sessions'

/**
 * The Dialogue session (planning/agents.md, Dialogue session): designs one node with you, inside
 * its dialogue file. It starts when you write, comes back warm or fresh through the one path,
 * posts its turns with `reply`, and finalizes into an Answer or Sections, after which B-aide
 * makes the pre-writeup and writeup commits.
 */

// ---- Reading the design ----

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*(\.[0-9a-f]{5})*$/

/** Loads a node's tree and the node, or says where the nearest existing ancestor is. */
async function nodeOrError(dir: string, id: unknown): Promise<{ tree: Tree; node: EndNode }> {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new ToolError(`"${String(id)}" isn't a node ID. IDs look like checkout.4f1a2.b7d05.`)
  const { tree } = await loadTree(dir, rootOf(id))
  const node = tree.nodes.get(id)
  if (node) return { tree, node }
  let at = parentOf(id)
  while (at && !tree.nodes.has(at)) at = parentOf(at)
  throw new ToolError(at ? `No node ${id}. Its nearest existing ancestor is ${at}.` : `No node ${id}, and no root endeavor ${rootOf(id)}.`)
}

/** The status line under a node's heading (tools.md, breadcrumb); none for a sectioned node. */
export function statusLine(state: LegacyState | undefined) {
  if (!state || state === 'sectioned') return null
  return state === 'solved' ? 'to build (new)' : state === 'stale' ? 'to build (stale)' : state
}

/** A node in full, then its ancestors' explanations, nearest first (planning/language.md, Breadcrumb read). */
export function breadcrumb(tree: Tree, id: string, states?: Map<string, LegacyState>): string {
  const node = tree.nodes.get(id)!
  const out: string[] = [`# ${node.title} {#${id}}`]
  const status = states ? statusLine(states.get(id)) : node.children.length ? null : node.answer === null ? 'open' : 'solved'
  if (status) out.push(`Status: ${status}`)
  if (node.explanation.trim()) out.push(node.explanation.trim())
  if (node.dependsOn.length) out.push(`Depends on: ${node.dependsOn.map((d) => `[${tree.nodes.get(d)?.title ?? d}](${d})`).join(', ')}`)
  if (node.answer !== null) out.push(`## Solution\n${node.answer.trim() || '(empty)'}`)
  if (node.children.length) {
    out.push(
      `## Sections\n${node.children
        .map((c) => tree.nodes.get(c))
        .filter(Boolean)
        .map((c) => `- ${c!.title} {#${c!.id}}: ${summaryOf(c!.explanation)}`)
        .join('\n')}`,
    )
  }
  const ancestors: string[] = []
  for (let at = parentOf(id); at; at = parentOf(at)) {
    const a = tree.nodes.get(at)
    if (a) ancestors.push(`## ${a.title} {#${at}}\n${a.explanation.trim()}`)
  }
  if (ancestors.length) out.push(`Ancestors, nearest first:\n\n${ancestors.join('\n\n')}`)
  return out.join('\n\n')
}

// ---- Argument checks (Claude Code doesn't check calls against the schema) ----

const headingsToBold = (text: string) => text.replace(/^#{1,6}\s+(.*)$/gm, '**$1**').replace(/[ \t]+$/gm, '').trim()

function checkFields(tool: string, args: Record<string, unknown>, fields: Record<string, 'string' | 'string?' | 'ids?' | 'int?'>) {
  const problems: string[] = []
  for (const key of Object.keys(args)) if (!(key in fields)) problems.push(`${tool}: ${key} isn't a parameter.`)
  for (const [key, kind] of Object.entries(fields)) {
    const value = args[key]
    if (value === undefined || value === null) {
      if (!kind.endsWith('?')) problems.push(`${tool}: ${key} is missing.`)
      continue
    }
    if (kind.startsWith('string') && typeof value !== 'string') problems.push(`${tool}: ${key} should be a string.`)
    if (kind === 'ids?' && (!Array.isArray(value) || value.some((v) => typeof v !== 'string'))) problems.push(`${tool}: ${key} should be a list of node IDs.`)
    if (kind === 'int?' && (typeof value !== 'number' || !Number.isInteger(value) || value < 1)) problems.push(`${tool}: ${key} should be a whole number from 1.`)
  }
  return problems
}

const fail = (heading: string, problems: string[]) => {
  if (!problems.length) return
  throw new ToolError(problems.length === 1 && !heading ? problems[0]! : `${heading}${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `- ${p}`).join('\n')}`)
}

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length

/** `depends_on` problems for a node: unknown IDs, itself or its line, and cycles. */
async function dependsProblems(dir: string, tree: Tree, id: string, ids: string[]): Promise<string[]> {
  const problems: string[] = []
  for (const dep of ids) {
    const sameRoot = rootOf(dep) === tree.rootId
    const exists = sameRoot ? tree.nodes.has(dep) : (await loadTree(dir, rootOf(dep))).tree.nodes.has(dep)
    if (!exists) problems.push(`depends_on: no node ${dep}.`)
    else if (dep === id) problems.push(`depends_on: ${dep} is this node.`)
    else if (id.startsWith(dep + '.')) problems.push(`depends_on: ${dep} is an ancestor of this node; a node is built as part of its ancestors.`)
    else if (dep.startsWith(id + '.')) problems.push(`depends_on: ${dep} is under this node; a node is built with its own children.`)
  }
  if (problems.length) return problems
  // A cycle: following Depends on (a sectioned node stands for its whole subtree) reaches this node or a node above or below it
  const related = (a: string, b: string) => a === b || a.startsWith(b + '.') || b.startsWith(a + '.')
  const edges = (from: string) => {
    const out: string[] = []
    for (const node of tree.nodes.values()) if (related(node.id, from) || node.id.startsWith(from + '.')) out.push(...(node.id === id ? ids : node.dependsOn))
    return out
  }
  for (const start of ids) {
    const seen = new Set<string>()
    const stack: { at: string; path: string[] }[] = [{ at: start, path: [start] }]
    while (stack.length) {
      const { at, path } = stack.pop()!
      if (related(at, id)) {
        const names = path.map((p) => tree.nodes.get(p)?.title ?? p)
        problems.push(`depends_on: ${names[0]} already depends on ${tree.nodes.get(id)?.title ?? id}${names.length > 1 ? ` (through ${names.slice(1).join(', ')})` : ''}, so this would be a cycle.`)
        break
      }
      if (seen.has(at)) continue
      seen.add(at)
      for (const next of edges(at)) if (rootOf(next) === tree.rootId) stack.push({ at: next, path: [...path, next] })
    }
  }
  return problems
}

const cleanIds = (ids: unknown) => [...new Set((ids as string[] | undefined) ?? [])].map((s) => s.trim())

// ---- The tools ----

const ID = { type: 'string', description: 'The node’s ID, e.g. checkout.4f1a2.b7d05.' }
const DEPENDS = { type: 'array', items: { type: 'string' }, description: 'IDs of nodes that must be built before this one. Replaces the node’s current list; pass [] to clear it. Leave out to keep it.' }

/** This session's own node, re-read. */
const own = (s: LiveSession) => nodeOrError(s.dir, s.for)

/** Files B-aide wrote in the endeavor worktree for this root and hasn't committed; a plan draft stays out until Build plan. */
function pendingFiles(s: LiveSession) {
  const worktree = endeavorWorktree(s.dir, s.root)
  return (worktree && readState(s.dir).pending[worktree]?.filter((f) => f.startsWith(`${ENDEAVORS_DIR}/${s.root}/`) && !f.endsWith('.build.md'))) || []
}

/** The two commits of a finalize (planning/language.md, Condensing): the Dialogue as it stands, then the writeup. */
async function condense(s: LiveSession, tree: Tree, node: EndNode, kind: 'Answer' | 'Sections') {
  const { file, rel } = dialoguePath(s.dir, node.id)
  const dialogueExists = existsSync(file)
  if (dialogueExists) await commitInEndeavor(s.dir, s.root, [rel], commitWithAgent(s, `Dialogue: ${node.title}`))
  if (dialogueExists) rmSync(file)
  const changed = writeTree(s.dir, tree)
  await commitInEndeavor(s.dir, s.root, [...new Set([...changed, ...pendingFiles(s), ...(dialogueExists ? [rel] : [])])], commitWithAgent(s, `${kind}: ${node.title}`))
  s.turn.finalized = true
}

const commitWithAgent = (s: LiveSession, subject: string) => commitMessage(subject, { agent: agentName(readState(s.dir).sessions[s.id]?.model ?? '') })

const randomSegment = () => randomBytes(3).toString('hex').slice(0, 5)

/** `breadcrumb`, shared by every agent: the node in full with its status line, then its ancestors. */
export function breadcrumbTool(): ToolDef {
  return {
    name: 'breadcrumb',
    description: 'Returns a node in full, with its explanation and its Answer or Sections, plus the explanations of its ancestors up to the root.',
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    run: async (s, args) => {
      fail('', checkFields('breadcrumb', args, { id: 'string' }))
      const { tree } = await nodeOrError(s.dir, args.id)
      const states = await legacyStates(s.dir, tree.rootId, tree, await readRootFiles(s.dir, tree.rootId))
      return breadcrumb(tree, args.id as string, states)
    },
  }
}

/**
 * `reopen`, shared by every agent: `reason` becomes the node's Dialogue's next turn. The result
 * is worded per role, and `after` does what reopening means for that role (for scoping, it
 * cancels the build).
 */
export function reopenTool(result: (id: string) => string, after?: (s: LiveSession, id: string) => void): ToolDef {
  return {
    name: 'reopen',
    description:
      'Opens a Dialogue on a node whose Answer is wrong, contradicts the code, or leaves open a decision your work needs, and pauses the work that waits on it. `reason` becomes the Dialogue’s first turn (or a new turn if one is open).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The node to reopen.' },
        reason: { type: 'string', description: 'What you found, where (with file paths), and why it matters, so the user can settle it without investigating again. Markdown.' },
      },
      required: ['id', 'reason'],
    },
    run: async (s, args) => {
      fail('', checkFields('reopen', args, { id: 'string', reason: 'string' }))
      const { tree } = await nodeOrError(s.dir, args.id)
      const reason = headingsToBold(String(args.reason))
      if (!reason) throw new ToolError('reason is empty. Say what you found and why it matters.')
      appendTurn(s.dir, tree, args.id as string, { name: 'Claude', text: reason })
      after?.(s, args.id as string)
      emit({ type: 'endeavor', project: s.dir, root: rootOf(args.id as string) })
      return result(args.id as string)
    },
  }
}

function dialogueTools(): ToolDef[] {
  return [
    breadcrumbTool(),
    reopenTool((id) => `Reopened ${id}; the user will settle it in its Dialogue. Carry on here.`),
    {
      name: 'reply',
      description: 'Posts your turn in this Dialogue. Call it once, at the end of your turn, with your whole answer, then end your turn. B-aide writes it into the Dialogue file under your name.',
      inputSchema: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'Your turn, in Markdown. Bold and lists for structure; no headings (they’re reserved for the design’s nodes).' },
          findings: {
            type: 'string',
            description:
              'What you learned exploring that bears on the decision and that someone starting from the file alone would need: file paths, constraints, approaches you ruled out and why. Shown collapsed under your turn.',
          },
        },
        required: ['message'],
      },
      run: async (s, args) => {
        fail('', checkFields('reply', args, { message: 'string', findings: 'string?' }))
        const message = headingsToBold(String(args.message).replace(/^\*\*Claude:\*\*\s*/, ''))
        if (!message) throw new ToolError('message is empty. Write your turn.')
        if (s.turn.replied) throw new ToolError('You’ve already replied this turn. End your turn; the user will answer.')
        if (s.turn.finalized) throw new ToolError('You finalized this turn, which closed the Dialogue; the user sees the result. End your turn.')
        const { tree } = await own(s)
        appendTurn(s.dir, tree, s.for, { name: 'Claude', text: message, findings: args.findings ? headingsToBold(String(args.findings)) : undefined })
        s.turn.replied = true
        return 'Posted. End your turn.'
      },
    },
    {
      name: 'history',
      description: 'Returns how a node’s Answer or Sections were reached: the full Dialogue as it stood just before it was condensed. Use it when the reasons behind a decision matter to the one in front of you.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'The node.' }, back: { type: 'integer', description: 'Which condensed Dialogue: 1 is the most recent, 2 the one before, and so on.', default: 1 } },
        required: ['id'],
      },
      run: async (s, args) => {
        fail('', checkFields('history', args, { id: 'string', back: 'int?' }))
        const id = args.id as string
        const { node } = await nodeOrError(s.dir, id)
        const back = (args.back as number | undefined) ?? 1
        const rel = `${ENDEAVORS_DIR}/${rootOf(id)}/${id}.dialogue.md`
        // A writeup commit deletes the dialogue file; the commit before it is the pre-writeup one
        const writeups = lines(await gitMaybe(s.dir, ['log', '--format=%H%x09%cs%x09%s', '--diff-filter=D', endeavorBranch(rootOf(id)), '--', rel]))
        if (!writeups.length) throw new ToolError(`${id} has never had a Dialogue condensed.`)
        if (back > writeups.length) throw new ToolError(`${id} has ${writeups.length} condensed Dialogue${writeups.length === 1 ? '' : 's'}; back: ${back} is too far.`)
        const [hash, date, subject] = writeups[back - 1]!.split('\t')
        const text = (await showFile(s.dir, `${hash}^`, rel)) ?? ''
        const into = subject?.startsWith('Sections') ? 'Sections' : 'an Answer'
        return `Dialogue ${back} of ${writeups.length} on ${node.title} (${id}), condensed ${date} into ${into}:\n\n${text}`
      },
    },
    {
      name: 'finalize_answer',
      description: 'Condenses this Dialogue into the node’s Answer and closes it. B-aide commits the Dialogue as it stands, writes the Answer into the node, deletes the Dialogue file and commits again.',
      inputSchema: {
        type: 'object',
        properties: {
          answer: {
            type: 'string',
            description:
              'The decided result, written for someone who never saw this Dialogue to build from: what to build, each decision, and the reason wherever a builder could otherwise go wrong. Markdown, no headings. Replaces any earlier Answer.',
          },
          explanation: { type: 'string', description: 'Only if the Dialogue changed what the endeavor is: its new explanation, whose first sentence is its summary. Leave out to keep the current one.' },
          depends_on: DEPENDS,
        },
        required: ['answer'],
      },
      run: async (s, args) => {
        const problems = checkFields('finalize_answer', args, { answer: 'string', explanation: 'string?', depends_on: 'ids?' })
        const { tree, node } = await own(s)
        const answer = typeof args.answer === 'string' ? headingsToBold(args.answer) : ''
        if (typeof args.answer === 'string' && !answer) problems.push('answer is empty. Write the decided result.')
        if (node.children.length)
          problems.push(`${node.title} has Sections, so it can't have an Answer too. To replace them with an Answer, delete its children with delete_child first; to keep them, call finalize_sections.`)
        const explanation = typeof args.explanation === 'string' ? headingsToBold(args.explanation) : undefined
        if (explanation !== undefined && wordCount(summaryOf(explanation)) > 30)
          problems.push(`explanation: the first sentence is ${wordCount(summaryOf(explanation))} words; the summary is copied wherever the node is listed, so keep it under about 25.`)
        const depends = args.depends_on === undefined ? undefined : cleanIds(args.depends_on)
        if (depends) problems.push(...(await dependsProblems(s.dir, tree, s.for, depends)))
        fail('Nothing was finalized; ', problems)
        node.answer = answer
        if (explanation !== undefined) node.explanation = explanation
        if (depends) node.dependsOn = depends
        await condense(s, tree, node, 'Answer')
        return `${node.title} now has its Answer; the Dialogue is committed and closed. End your turn. If the user objects, reply as usual: that reopens the node.`
      },
    },
    {
      name: 'create_child',
      description: 'Adds a child endeavor to this node, for when the Dialogue shows the endeavor has several parts. Written at once; the split takes effect when you call finalize_sections.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short, unique among its siblings.' },
          explanation: { type: 'string', description: 'What this part is and what was decided about it alone. The first sentence is its summary.' },
          depends_on: { type: 'array', items: { type: 'string' }, description: 'IDs of nodes this child needs built first. A sibling created earlier in this turn can be named by its ID from that call’s result.' },
          seed: { type: 'string', description: 'What’s still open about this child: where the discussion stands, as the opening turn of the child’s own Dialogue. Leave out when nothing is open.' },
          after: { type: 'string', description: 'ID of the sibling to place it after. Leave out to add it at the end.' },
        },
        required: ['title', 'explanation'],
      },
      run: async (s, args) => {
        const problems = checkFields('create_child', args, { title: 'string', explanation: 'string', depends_on: 'ids?', seed: 'string?', after: 'string?' })
        const { tree, node } = await own(s)
        const title = typeof args.title === 'string' ? args.title.trim() : ''
        const explanation = typeof args.explanation === 'string' ? headingsToBold(args.explanation) : ''
        if (typeof args.title === 'string' && !title) problems.push('title is empty.')
        if (typeof args.explanation === 'string' && !explanation) problems.push('explanation is empty.')
        const twin = node.children.map((c) => tree.nodes.get(c)!).find((c) => c?.title.toLowerCase() === title.toLowerCase())
        if (title && twin) problems.push(`${node.title} already has a child "${twin.title}" (${twin.id}); use update_child to change it.`)
        if (typeof args.after === 'string' && !node.children.includes(args.after)) problems.push(`after: ${args.after} isn't a child of ${node.title}.`)
        if (explanation && wordCount(summaryOf(explanation)) > 30) problems.push(`explanation: the first sentence is ${wordCount(summaryOf(explanation))} words; keep the summary under about 25.`)
        let id = ''
        do id = `${s.for}.${randomSegment()}`
        while (tree.nodes.has(id))
        const depends = cleanIds(args.depends_on)
        if (depends.length) {
          tree.nodes.set(id, { id, title, explanation, dependsOn: [], answer: null, children: [] })
          problems.push(...(await dependsProblems(s.dir, tree, id, depends)))
          tree.nodes.delete(id)
        }
        fail('The child wasn’t created; ', problems)
        if (depthOf(id) > 40) throw new ToolError('This tree is too deep.')
        tree.nodes.set(id, { id, title, explanation, dependsOn: depends, answer: null, children: [] })
        const at = typeof args.after === 'string' ? node.children.indexOf(args.after) + 1 : node.children.length
        node.children.splice(at, 0, id)
        writeTree(s.dir, tree)
        const seed = typeof args.seed === 'string' ? headingsToBold(args.seed) : ''
        if (seed) appendTurn(s.dir, tree, id, { name: 'Claude', text: seed })
        return `Created ${title} (${id})${seed ? ', with a seed' : ''}.`
      },
    },
    {
      name: 'update_child',
      description: 'Changes one of this node’s children: its title, explanation, dependencies or place. Its ID stays. Pass only what changes.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The child.' },
          title: { type: 'string', description: 'New title.' },
          explanation: { type: 'string', description: 'New explanation, whole.' },
          depends_on: { type: 'array', items: { type: 'string' }, description: 'Replaces its list; [] clears it.' },
          after: { type: 'string', description: 'ID of the sibling to move it after; "" moves it first.' },
        },
        required: ['id'],
      },
      run: async (s, args) => {
        const problems = checkFields('update_child', args, { id: 'string', title: 'string?', explanation: 'string?', depends_on: 'ids?', after: 'string?' })
        const { tree, node } = await own(s)
        const id = args.id as string
        const child = tree.nodes.get(id)
        if (!child || !node.children.includes(id)) {
          const list = node.children.map((c) => `${tree.nodes.get(c)?.title} (…${c.slice(-5)})`).join(', ')
          throw new ToolError(`${id} isn't a child of ${node.title}.${list ? ` Its children: ${list}.` : ''}`)
        }
        const changed = ['title', 'explanation', 'depends_on', 'after'].filter((k) => args[k] !== undefined)
        if (!changed.length) problems.push('Pass at least one of title, explanation, depends_on or after.')
        if (typeof args.after === 'string' && args.after !== '' && (!node.children.includes(args.after) || args.after === id)) problems.push(`after: ${args.after} isn't another child of ${node.title}.`)
        const depends = args.depends_on === undefined ? undefined : cleanIds(args.depends_on)
        if (depends) problems.push(...(await dependsProblems(s.dir, tree, id, depends)))
        fail('The child wasn’t updated; ', problems)
        if (typeof args.title === 'string' && args.title.trim()) child.title = args.title.trim()
        if (typeof args.explanation === 'string') child.explanation = headingsToBold(args.explanation)
        if (depends) child.dependsOn = depends
        if (typeof args.after === 'string') {
          node.children = node.children.filter((c) => c !== id)
          node.children.splice(args.after === '' ? 0 : node.children.indexOf(args.after) + 1, 0, id)
        }
        writeTree(s.dir, tree)
        return `Updated ${child.title}: ${changed.join(', ')}.`
      },
    },
    {
      name: 'delete_child',
      description: 'Deletes one of this node’s children and everything under it. Built code stays where it is: say in another child’s explanation what happens to it.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'The child.' }, reason: { type: 'string', description: 'Why it goes. Kept in the commit, so the user sees it in review.' } },
        required: ['id', 'reason'],
      },
      run: async (s, args) => {
        fail('', checkFields('delete_child', args, { id: 'string', reason: 'string' }))
        const { tree, node } = await own(s)
        const id = args.id as string
        if (!node.children.includes(id)) throw new ToolError(`${id} isn't a child of ${node.title}.`)
        if (!String(args.reason).trim()) throw new ToolError('reason is empty. Say why this child goes.')
        const gone = [...tree.nodes.keys()].filter((n) => n === id || n.startsWith(id + '.'))
        const title = tree.nodes.get(id)!.title
        for (const n of gone) {
          tree.nodes.delete(n)
          const { file } = dialoguePath(s.dir, n)
          if (existsSync(file)) rmSync(file)
        }
        node.children = node.children.filter((c) => c !== id)
        writeTree(s.dir, tree)
        const reasons = ((s.turn.deleted as string[] | undefined) ?? []).concat(`${title}: ${String(args.reason).trim()}`)
        s.turn.deleted = reasons
        return `Deleted ${title}${gone.length > 1 ? ` and ${gone.length - 1} node${gone.length === 2 ? '' : 's'} under it` : ''}.`
      },
    },
    {
      name: 'finalize_sections',
      description: 'Closes this Dialogue with the node split into its children. B-aide commits the Dialogue as it stands, writes the explanation, deletes the Dialogue file and commits again, children and their seeds included.',
      inputSchema: {
        type: 'object',
        properties: {
          explanation: { type: 'string', description: 'The endeavor’s explanation, keeping what was decided for the whole. What’s about one child belongs in that child. The first sentence is its summary.' },
          depends_on: DEPENDS,
        },
        required: ['explanation'],
      },
      run: async (s, args) => {
        const problems = checkFields('finalize_sections', args, { explanation: 'string', depends_on: 'ids?' })
        const { tree, node } = await own(s)
        const explanation = typeof args.explanation === 'string' ? headingsToBold(args.explanation) : ''
        if (typeof args.explanation === 'string' && !explanation) problems.push('explanation is empty.')
        if (!node.children.length) problems.push(`${node.title} has no children yet. Create them with create_child, or call finalize_answer for an Answer.`)
        if (explanation && wordCount(summaryOf(explanation)) > 30) problems.push(`explanation: the first sentence is ${wordCount(summaryOf(explanation))} words; keep the summary under about 25.`)
        const depends = args.depends_on === undefined ? undefined : cleanIds(args.depends_on)
        if (depends) problems.push(...(await dependsProblems(s.dir, tree, s.for, depends)))
        fail('Nothing was finalized; ', problems)
        node.explanation = explanation
        node.answer = null
        if (depends) node.dependsOn = depends
        await condense(s, tree, node, 'Sections')
        const seeded = node.children.filter((c) => existsSync(dialoguePath(s.dir, c).file)).length
        return `${node.title} now has ${node.children.length} Sections${seeded ? `; ${seeded} ha${seeded === 1 ? 's a seed' : 've seeds'} waiting in their Dialogues` : ''}. The Dialogue is committed and closed. End your turn.`
      },
    },
  ]
}

// ---- Starting and coming back ----

const hashTurns = (turns: DialogueTurn[]) => createHash('sha1').update(JSON.stringify(turns.map((t) => [t.name, t.text, t.findings ?? '']))).digest('hex')

const turnsText = (turns: DialogueTurn[]) => turns.map((t) => `**${t.name}:** ${t.text}${t.findings ? `\n\n<details><summary>Findings</summary>\n\n${t.findings}\n\n</details>` : ''}`).join('\n\n')

function readTurns(dir: string, id: string): DialogueTurn[] {
  const { file } = dialoguePath(dir, id)
  return existsSync(file) ? (parseDialogue(readFileSync(file, 'utf8')) ?? []) : []
}

type Trigger = 'reply' | 'finalize' | 'opened'

/** The Dialogue job for a node: its tools, its first message, and what's new for a resume. */
async function dialogueJob(dir: string, id: string, trigger: Trigger): Promise<AgentJob> {
  const root = rootOf(id)
  const worktree = endeavorWorktree(dir, root)
  if (!worktree) throw new Error(`${root} has no endeavor worktree.`)
  const name = await yourName(dir)
  // Until chunk 3 runs Dialogue as a pipe: the project's `dialogue` pipe supplies its model, effort, turns and rules
  const pipe = await pipeRunSettings(dir, 'dialogue', { model: DEFAULT_MODEL, effort: 'medium', maxTurns: { base: 30, perNode: 0, cap: 30 } })
  const sessionId = readState(dir).dialogueSessions[`dialogue:${id}`]
  const record = sessionId ? readState(dir).sessions[sessionId] : undefined
  const turnsNow = readTurns(dir, id)
  // A hand edit to turns the session already saw: it can't be resumed
  const editedByHand = Boolean(record?.seenTurns && record.seenHash && hashTurns(turnsNow.slice(0, record.seenTurns)) !== record.seenHash)

  return {
    dir,
    agent: 'dialogue',
    for: id,
    root,
    cwd: worktree,
    rules: agenticRulesFor('dialogue', pipe.catalog),
    model: pipe.model,
    effort: pipe.effort,
    builtInTools: ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'],
    claudeMd: true,
    maxTurns: Math.min(pipe.maxTurns.cap, pipe.maxTurns.base),
    tools: dialogueTools(),
    forceFresh: editedByHand,
    fresh: async () => {
      const parts = templateParts('dialogue.first-message')
      const { tree, node } = await nodeOrError(dir, id)
      const turns = readTurns(dir, id)
      const values = { title: node.title, id, name, worktree_path: worktree, breadcrumb: breadcrumb(tree, id), dialogue: turnsText(turns) }
      const out = [fill(parts['1'] ?? '', values)]
      if (turns.length) out.push(fill(parts['2'] ?? '', values))
      out.push(fill(parts[trigger === 'reply' ? '3a' : trigger === 'finalize' ? '3c' : '3b'] ?? '', values))
      return out.join('\n\n')
    },
    resumed: async () => {
      const parts = templateParts('dialogue.first-message')
      const turns = readTurns(dir, id)
      const seen = record?.seenTurns ?? 0
      const fresh = turns.slice(seen)
      // Your latest message is said as the message itself, after anything else that's new
      const last = trigger === 'reply' ? fresh.filter((t) => t.who === 'you').pop() : undefined
      const others = fresh.filter((t) => t !== last)
      const template = parts['4'] ?? ''
      const values = { name, new_turns: turnsText(others) }
      const header = others.length ? fill(template.split('{message')[0]!.trim(), values) : ''
      const message = trigger === 'finalize' ? `${name} asked you to finalize now.` : (last?.text ?? `${name} is waiting for your reply.`)
      return [header, message].filter(Boolean).join('\n\n')
    },
    onEnd: async (end, session) => {
      const turns = readTurns(dir, id)
      updateState(dir, (s) => {
        const r = s.sessions[session.id]
        if (r) {
          r.seenTurns = turns.length
          r.seenHash = hashTurns(turns)
        }
      })
      if (end.outcome === 'success' && !session.turn.replied && !session.turn.finalized) {
        // It ended without replying: say so in the Dialogue rather than leave your message unanswered in silence
        const { tree } = await loadTree(dir, root)
        if (tree.nodes.has(id)) appendTurn(dir, tree, id, { name: 'B-aide', text: 'The session ended its turn without replying. Write again, or press Retry.' })
      }
    },
  }
}

onQueued('dialogue', async (job, messages) => {
  const { tree } = await loadTree(job.dir, job.root)
  const name = await yourName(job.dir)
  for (const text of messages) appendTurn(job.dir, tree, job.for, { name, text })
  updateState(job.dir, (s) => {
    const run = s.runs[job.for]
    if (run) run.queued = []
  })
  await runAgent(await dialogueJob(job.dir, job.for, 'reply'))
})

/**
 * You wrote in a node's Dialogue (or on a solved node, which reopens it). Your turn goes into
 * the file at once; if the session is mid-run, the message waits and goes when it finishes.
 * `alreadyWritten` when the caller wrote the turn itself (a new root's first message).
 */
export async function dialogueMessage(dir: string, id: string, text: string, alreadyWritten = false) {
  const message = text.trim()
  if (!message) throw new Error('Write a message first.')
  const { tree } = await nodeOrError(dir, id).catch((error: unknown) => {
    throw new Error(error instanceof Error ? error.message : String(error))
  })
  if (isRunning(dir, id)) {
    queueMessage(dir, id, message)
    emit({ type: 'endeavor', project: dir, root: rootOf(id) })
    return
  }
  if (!alreadyWritten) appendTurn(dir, tree, id, { name: await yourName(dir), text: message })
  clearRun(dir, id)
  await runAgent(await dialogueJob(dir, id, 'reply'))
}

/** Finalize: the session condenses now. */
export async function dialogueFinalize(dir: string, id: string) {
  if (isRunning(dir, id)) throw new Error('The session is still working; wait for its reply, then Finalize.')
  clearRun(dir, id)
  await runAgent(await dialogueJob(dir, id, 'finalize'))
}

/** Retry after a failed run: back through the one path, told to carry on. */
export async function dialogueRetry(dir: string, id: string) {
  clearRun(dir, id)
  await runAgent(await dialogueJob(dir, id, 'reply'), 'retry', 'Your last run stopped before you replied. Carry on: answer the latest turn in the Dialogue.')
}
