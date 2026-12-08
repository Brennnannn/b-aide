import { existsSync, rmSync } from 'node:fs'
import { unitTop, type PipelineSnapshot, type Segment } from '../../shared/node-state'
import type { Approves } from '../../shared/pipeline'
import { emit } from '../events'
import { gitMaybe, lines, showFile } from '../git'
import { readState, runKey, updateState } from '../state'
import { depthOf, parentOf, parseTree, rootOf, summaryOf } from '../endeavors/format'
import { rootPipeline } from '../endeavors/states'
import { appendTurn, conversationPath, endeavorBranch, readRootFiles, writeTree } from '../endeavors/store'
import { agentName, ToolError, type LiveSession, type ToolDef } from '../agents/sessions'
import { checkFields, cleanIds, dependsProblems, fail, headingsToBold, nodeOrError, randomSegment, wordCount } from '../agents/tool-checks'
import { landApproval, previewApproval, type ApprovalDraft } from './approvals'

/**
 * B-aide's tools for an agent pipe (planning/pipeline-build.md, Agent tools). Every agent pipe
 * gets `offer_approval`, `throw_concern`, `reply` and `breadcrumb`; a node pipe also gets the tree
 * tools (`write_answer`, `create_child`, `update_child`, `delete_child`) and `history`, since it
 * acts on a tree node (pipeline.md, What a pipe holds: B-aide's tools come from where the pipe sits).
 */

/** What a run's tools need beyond the session: its pipe's place and settings in the root's snapshot. */
export type PipeRunSettings = { snapshot: PipelineSnapshot; approves: Approves; nodePipe: boolean }

const ID = { type: 'string', description: 'The node’s ID, e.g. checkout.4f1a2.b7d05.' }
const DEPENDS = { type: 'array', items: { type: 'string' }, description: 'IDs of nodes that must be built before this one. Replaces the node’s current list; pass [] to clear it. Leave out to keep it.' }

const SEGMENT_WORDS: Record<Segment['state'], string> = { approved: 'approved', running: 'running', waiting: 'waiting on the user', stale: 'stale', paused: 'paused on a concern', failed: 'failed', empty: 'not reached' }

/** A node in full with where it is in the pipeline, then its ancestors' explanations, nearest first (planning/language.md, Breadcrumb read). */
export async function pipeBreadcrumb(dir: string, id: string): Promise<string> {
  const root = rootOf(id)
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const pipeline = await rootPipeline(dir, root, tree, files)
  const node = tree.nodes.get(id)!
  const out: string[] = [`# ${node.title} {#${id}}`]
  const strip = pipeline.state?.strips.get(id)
  if (strip && pipeline.snapshot) {
    const name = (pipe: string) => pipeline.snapshot!.pipes.find((p) => p.id === pipe)?.name ?? pipe
    out.push(`Pipeline: ${strip.segments.map((s) => `${name(s.pipe)} ${SEGMENT_WORDS[s.state]}${s.stale && s.state !== 'stale' ? ' (its approval is stale)' : ''}`).join(', ')}`)
  }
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

/**
 * The approval a run would make now: its subject (a node pipe's names what the node holds, an
 * Answer or Sections), and whether every node already has a current approval by this pipe.
 */
export async function approvalDraft(dir: string, run: { pipe: string; unit: string; nodes: string[] }, summary: string, model: string, nodePipe: boolean): Promise<ApprovalDraft> {
  const root = rootOf(run.unit)
  const files = await readRootFiles(dir, root)
  const { tree } = parseTree(root, files)
  const pipeline = await rootPipeline(dir, root, tree, files)
  const name = pipeline.snapshot?.pipes.find((p) => p.id === run.pipe)?.name ?? run.pipe
  const top = tree.nodes.get(unitTop(run.unit))
  const start = pipeline.state?.starts.find((s) => s.pipe === run.pipe && s.unit === run.unit)
  const subject = nodePipe ? `${top?.children.length ? 'Sections' : 'Answer'}: ${top?.title ?? run.unit}` : `${name}: ${top?.title ?? run.unit}`
  return { dir, root, pipe: { id: run.pipe, name }, unit: run.unit, nodes: run.nodes, subject, summary, agent: agentName(model), alreadyCurrent: Boolean(start && start.batch.length === 0) }
}

const sessionModel = (s: LiveSession) => readState(s.dir).sessions[s.id]?.model ?? ''
const pipeOf = (s: LiveSession) => {
  if (!s.pipe) throw new ToolError('This session isn’t a pipe’s run.')
  return s.pipe
}
/** This run's own node (a node pipe's unit is one tree node), re-read. */
const own = (s: LiveSession) => nodeOrError(s.dir, unitTop(pipeOf(s).unit))

const closedTurn = (s: LiveSession) => {
  if (s.turn.offered) throw new ToolError('You’ve offered your approval this turn; the user decides now. End your turn.')
  if (s.turn.concern) throw new ToolError('You’ve thrown a concern this turn, which paused this run. End your turn.')
}

function commonTools(settings: PipeRunSettings): ToolDef[] {
  return [
    {
      name: 'breadcrumb',
      description: 'Returns a node in full, with where it is in the pipeline, its explanation and its Answer or Sections, plus the explanations of its ancestors up to the root.',
      inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
      run: async (s, args) => {
        fail('', checkFields('breadcrumb', args, { id: 'string' }))
        await nodeOrError(s.dir, args.id)
        return pipeBreadcrumb(s.dir, args.id as string)
      },
    },
    {
      name: 'reply',
      description: 'Posts your turn in this run’s conversation with the user. Call it once, at the end of your turn, with your whole answer, then end your turn. B-aide writes it into the conversation file under your name.',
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
        const pipe = pipeOf(s)
        const message = headingsToBold(String(args.message).replace(/^\*\*Claude:\*\*\s*/, ''))
        if (!message) throw new ToolError('message is empty. Write your turn.')
        if (s.turn.replied) throw new ToolError('You’ve already replied this turn. End your turn; the user will answer.')
        if (s.turn.offered === 'landed') throw new ToolError('Your approval has landed, which closed this conversation. End your turn.')
        const { tree } = await nodeOrError(s.dir, unitTop(pipe.unit))
        appendTurn(s.dir, tree, pipe.unit, pipe.id, { name: 'Claude', text: message, findings: args.findings ? headingsToBold(String(args.findings)) : undefined })
        s.turn.replied = true
        return 'Posted. End your turn.'
      },
    },
    {
      name: 'offer_approval',
      description:
        settings.approves === 'you'
          ? 'Offers your work on this unit for the user’s approval. B-aide commits it as it stands, and the user Accepts it, which lands it, or Declines it with their words, which come back to you as your next message. Call it once you believe the work is done, then end your turn.'
          : 'Approves your work on this unit: B-aide commits it as it stands and lands it at once, and the pipes after this one take it from there. Call it once the work is done, then end your turn.',
      inputSchema: {
        type: 'object',
        properties: { summary: { type: 'string', description: 'What you did, in a few lines, for the user and for the next pipe: the manifest that travels with the commit. Markdown, no headings.' } },
        required: ['summary'],
      },
      run: async (s, args) => {
        fail('', checkFields('offer_approval', args, { summary: 'string' }))
        const pipe = pipeOf(s)
        closedTurn(s)
        const summary = headingsToBold(String(args.summary))
        if (!summary) throw new ToolError('summary is empty. Say what you did.')
        if (settings.nodePipe) {
          const { node } = await own(s)
          if (node.children.length && node.answer !== null) throw new ToolError(`${node.title} has both Sections and an Answer. Delete its children with delete_child, or clear the Answer: a node holds one or the other.`)
        }
        const draft = await approvalDraft(s.dir, { pipe: pipe.id, unit: pipe.unit, nodes: pipe.nodes }, summary, sessionModel(s), settings.nodePipe)
        if (settings.approves === 'automatically') {
          const landed = await landApproval(draft)
          s.turn.offered = 'landed'
          return landed.commit ? `Approved: ${draft.subject} landed as ${landed.commit.slice(0, 7)}. End your turn.` : 'Nothing changed since this pipe last approved this unit, so no approval was needed. End your turn.'
        }
        const preview = await previewApproval(draft)
        updateState(s.dir, (state) => {
          const record = state.pipeRuns[runKey(pipe.id, pipe.unit)]
          if (record) record.offer = { summary, commit: preview.commit, base: preview.base, at: new Date().toISOString() }
        })
        s.turn.offered = 'waiting'
        emit({ type: 'endeavor', project: s.dir, root: rootOf(pipe.unit) })
        return 'Offered. The user will Accept it, or Decline with their words, which come back to you as your next message. End your turn.'
      },
    },
    {
      name: 'throw_concern',
      description:
        'Pauses this run because something upstream is wrong, or asks the user. target "self" asks the user in this run’s own conversation; { pipe, nodes } names an earlier pipe (or this one) and the nodes whose work is wrong, and your reason opens that pipe’s conversation on each node.',
      inputSchema: {
        type: 'object',
        properties: {
          target: {
            description: '"self" to ask the user here, or { "pipe": "<pipe id>", "nodes": ["<node id>", …] }.',
            anyOf: [
              { type: 'string', enum: ['self'] },
              { type: 'object', properties: { pipe: { type: 'string' }, nodes: { type: 'array', items: { type: 'string' } } }, required: ['pipe', 'nodes'] },
            ],
          },
          reason: { type: 'string', description: 'What you found, where (with file paths), and why it matters, so it can be settled without investigating again. Markdown, no headings.' },
        },
        required: ['target', 'reason'],
      },
      run: async (s, args) => {
        const pipe = pipeOf(s)
        closedTurn(s)
        const reason = typeof args.reason === 'string' ? headingsToBold(args.reason) : ''
        if (!reason) throw new ToolError('reason is empty. Say what you found and why it matters.')
        const target = args.target
        const { tree } = await nodeOrError(s.dir, unitTop(pipe.unit))
        if (target === 'self') {
          appendTurn(s.dir, tree, pipe.unit, pipe.id, { name: 'Claude', text: reason })
          s.turn.concern = { self: true }
          return 'Asked. The user’s answer comes back to you as your next message. End your turn.'
        }
        if (!target || typeof target !== 'object' || Array.isArray(target)) throw new ToolError('target should be "self" or { "pipe": "<pipe id>", "nodes": ["<node id>"] }.')
        const { pipe: targetPipe, nodes } = target as { pipe?: unknown; nodes?: unknown }
        const order = settings.snapshot.pipes.map((p) => p.id)
        const at = order.indexOf(String(targetPipe))
        if (at < 0) throw new ToolError(`No pipe ${String(targetPipe)} in this root’s pipeline. Its pipes: ${order.join(', ')}.`)
        if (at > order.indexOf(pipe.id)) throw new ToolError(`${String(targetPipe)} comes after this pipe; a concern goes to this pipe or an earlier one.`)
        if (settings.snapshot.pipes[at]!.appliesTo !== 'node') throw new ToolError(`${String(targetPipe)} isn’t a node pipe. Concerns at consolidations come with a later build of B-aide; ask the user with target "self".`)
        const ids = cleanIds(nodes)
        if (!ids.length) throw new ToolError('target.nodes is empty: name the nodes whose work is wrong.')
        for (const id of ids) if (!tree.nodes.has(id)) throw new ToolError(`No node ${id} in this root.`)
        for (const id of ids) appendTurn(s.dir, tree, id, String(targetPipe), { name: 'Claude', text: reason })
        emit({ type: 'endeavor', project: s.dir, root: tree.rootId })
        if (String(targetPipe) === pipe.id) return `Opened ${pipe.name}’s conversation on ${ids.join(', ')} with your reason; the user settles it there. Carry on here.`
        s.turn.concern = { pausedOn: ids[0]! }
        return `Thrown at ${settings.snapshot.pipes[at]!.name} on ${ids.join(', ')}. This run pauses with its work kept until the user settles it. End your turn.`
      },
    },
  ]
}

function nodeTools(settings: PipeRunSettings): ToolDef[] {
  const firstPipe = settings.snapshot.pipes[0]!.id
  return [
    {
      name: 'history',
      description:
        'Returns how a node’s approved work was reached in this pipe: the full conversation as it stood just before an approval closed it. Use it when the reasons behind a decision matter to the one in front of you.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'The node.' }, back: { type: 'integer', description: 'Which closed conversation: 1 is the most recent, 2 the one before, and so on.', default: 1 } },
        required: ['id'],
      },
      run: async (s, args) => {
        fail('', checkFields('history', args, { id: 'string', back: 'int?' }))
        const pipe = pipeOf(s)
        const id = args.id as string
        const { node } = await nodeOrError(s.dir, id)
        const back = (args.back as number | undefined) ?? 1
        const { rel } = conversationPath(s.dir, id, pipe.id)
        // An approval deletes the conversation file; its parent is the conversation as it stood
        const closings = lines(await gitMaybe(s.dir, ['log', '--format=%H%x09%cs%x09%s', '--diff-filter=D', endeavorBranch(rootOf(id)), '--', rel]))
        if (!closings.length) throw new ToolError(`${id} has never had a ${pipe.name} conversation closed.`)
        if (back > closings.length) throw new ToolError(`${id} has ${closings.length} closed conversation${closings.length === 1 ? '' : 's'}; back: ${back} is too far.`)
        const [hash, date, subject] = closings[back - 1]!.split('\t')
        const text = (await showFile(s.dir, `${hash}^`, rel)) ?? ''
        return `Conversation ${back} of ${closings.length} with ${pipe.name} on ${node.title} (${id}), closed ${date} by "${subject}":\n\n${text}`
      },
    },
    {
      name: 'write_answer',
      description:
        'Writes this node’s Answer, explanation or dependencies, at once, into the node’s file. Nothing is committed until your approval lands. For Sections, shape the children with the child tools and use this only for the explanation.',
      inputSchema: {
        type: 'object',
        properties: {
          answer: {
            type: 'string',
            description:
              'The decided result, written for someone who never saw the conversation to build from: what to build, each decision, and the reason wherever a builder could otherwise go wrong. Markdown, no headings. Replaces any earlier Answer. Leave out on a node with Sections.',
          },
          explanation: { type: 'string', description: 'The node’s new explanation, whose first sentence is its summary. Leave out to keep the current one.' },
          depends_on: DEPENDS,
        },
      },
      run: async (s, args) => {
        const problems = checkFields('write_answer', args, { answer: 'string?', explanation: 'string?', depends_on: 'ids?' })
        closedTurn(s)
        const { tree, node } = await own(s)
        if (args.answer === undefined && args.explanation === undefined && args.depends_on === undefined) problems.push('Pass at least one of answer, explanation or depends_on.')
        const answer = typeof args.answer === 'string' ? headingsToBold(args.answer) : undefined
        if (answer !== undefined && !answer) problems.push('answer is empty. Write the decided result.')
        if (answer !== undefined && node.children.length)
          problems.push(`${node.title} has Sections, so it can't have an Answer too. To replace them with an Answer, delete its children with delete_child first; to keep them, leave answer out.`)
        const explanation = typeof args.explanation === 'string' ? headingsToBold(args.explanation) : undefined
        if (explanation !== undefined && !explanation) problems.push('explanation is empty.')
        if (explanation && wordCount(summaryOf(explanation)) > 30)
          problems.push(`explanation: the first sentence is ${wordCount(summaryOf(explanation))} words; the summary is copied wherever the node is listed, so keep it under about 25.`)
        const depends = args.depends_on === undefined ? undefined : cleanIds(args.depends_on)
        if (depends) problems.push(...(await dependsProblems(s.dir, tree, node.id, depends)))
        fail('Nothing was written; ', problems)
        if (answer !== undefined) node.answer = answer
        if (explanation !== undefined) node.explanation = explanation
        if (depends) node.dependsOn = depends
        writeTree(s.dir, tree)
        const what = [answer !== undefined && 'Answer', explanation !== undefined && 'explanation', depends && 'dependencies'].filter(Boolean).join(', ')
        return `Wrote ${node.title}’s ${what}. Offer your approval when the work is done.`
      },
    },
    {
      name: 'create_child',
      description: 'Adds a child endeavor to this node, for when it turns out to have several parts: the node then holds Sections instead of an Answer. Written at once; committed when your approval lands.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short, unique among its siblings.' },
          explanation: { type: 'string', description: 'What this part is and what was decided about it alone. The first sentence is its summary.' },
          depends_on: { type: 'array', items: { type: 'string' }, description: 'IDs of nodes this child needs built first. A sibling created earlier in this turn can be named by its ID from that call’s result.' },
          seed: { type: 'string', description: 'What’s still open about this child: where the discussion stands, as the opening turn of its own conversation with the first pipe. Leave out when nothing is open.' },
          after: { type: 'string', description: 'ID of the sibling to place it after. Leave out to add it at the end.' },
        },
        required: ['title', 'explanation'],
      },
      run: async (s, args) => {
        const problems = checkFields('create_child', args, { title: 'string', explanation: 'string', depends_on: 'ids?', seed: 'string?', after: 'string?' })
        closedTurn(s)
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
        do id = `${node.id}.${randomSegment()}`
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
        const hadAnswer = node.answer !== null
        node.answer = null
        writeTree(s.dir, tree)
        const seed = typeof args.seed === 'string' ? headingsToBold(args.seed) : ''
        if (seed) appendTurn(s.dir, tree, id, firstPipe, { name: 'Claude', text: seed })
        return `Created ${title} (${id})${seed ? ', with a seed' : ''}.${hadAnswer ? ` ${node.title}’s Answer is gone: a node with Sections holds none.` : ''}`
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
        closedTurn(s)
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
        properties: { id: { type: 'string', description: 'The child.' }, reason: { type: 'string', description: 'Why it goes. Kept in the conversation, so the user sees it in review.' } },
        required: ['id', 'reason'],
      },
      run: async (s, args) => {
        fail('', checkFields('delete_child', args, { id: 'string', reason: 'string' }))
        closedTurn(s)
        const { tree, node } = await own(s)
        const id = args.id as string
        if (!node.children.includes(id)) throw new ToolError(`${id} isn't a child of ${node.title}.`)
        if (!String(args.reason).trim()) throw new ToolError('reason is empty. Say why this child goes.')
        const gone = [...tree.nodes.keys()].filter((n) => n === id || n.startsWith(id + '.'))
        const title = tree.nodes.get(id)!.title
        for (const n of gone) {
          tree.nodes.delete(n)
          for (const p of settings.snapshot.pipes) {
            const { file } = conversationPath(s.dir, n, p.id)
            if (existsSync(file)) rmSync(file)
          }
        }
        node.children = node.children.filter((c) => c !== id)
        writeTree(s.dir, tree)
        return `Deleted ${title}${gone.length > 1 ? ` and ${gone.length - 1} node${gone.length === 2 ? '' : 's'} under it` : ''}. Say why in your summary when you offer your approval.`
      },
    },
  ]
}

/** Every tool a run of this pipe gets, by where the pipe sits. */
export const pipeTools = (settings: PipeRunSettings): ToolDef[] => [...commonTools(settings), ...(settings.nodePipe ? nodeTools(settings) : [])]

