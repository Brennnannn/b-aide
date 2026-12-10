import { existsSync, rmSync } from 'node:fs'
import { unitTop, type PipelineSnapshot, type Segment } from '../../shared/node-state'
import { SIGN_OFF, type Approves } from '../../shared/pipeline'
import { emit } from '../events'
import { gitMaybe, lines, showFile } from '../git'
import { readState, runKey, updateState } from '../state'
import { depthOf, parentOf, parseTree, rootOf, summaryOf } from '../endeavors/format'
import { rootPipeline } from '../endeavors/states'
import { appendTurn, artifactPath, conversationPath, endeavorBranch, readRootFiles, runSpace, unitWorktree, writeTree, yourName } from '../endeavors/store'
import { agentName, ToolError, type LiveSession, type ToolDef } from '../agents/sessions'
import { checkFields, cleanIds, dependsProblems, fail, headingsToBold, nodeOrError, randomSegment, wordCount } from '../agents/tool-checks'
import { nodeOfferProblems, offerThrough, threshold, type ExitRun } from './exit'
import { concernUnits, type ThrownConcern } from './concerns'
import { signOffOffered } from './runner'

/**
 * B-aide's tools for an agent pipe (planning/pipeline-build.md, Agent tools). Every agent pipe
 * gets `offer_approval`, `throw_concern`, `reply` and `breadcrumb`; a node pipe also gets the tree
 * tools (`write_answer`, `create_child`, `update_child`, `delete_child`) and `history`, since it
 * acts on a tree node (pipeline.md, What a pipe holds: B-aide's tools come from where the pipe sits).
 */

/** What a run's tools need beyond the session: its pipe's place and settings in the root's snapshot. */
export type PipeRunSettings = { snapshot: PipelineSnapshot; approves: Approves; nodePipe: boolean; consolidated: boolean }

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
  if (s.turn.escalated) throw new ToolError('Your rules’ failures went to the user this turn. Write them your turn with reply, then end your turn.')
}

/** The run as its exit needs it: in its unit's worktree (a consolidated unit's own, or the root's). */
async function exitRun(s: LiveSession): Promise<ExitRun> {
  const pipe = pipeOf(s)
  const root = rootOf(pipe.unit)
  const space = runSpace(s.dir, pipe.id, pipe.unit)
  const worktree = unitWorktree(s.dir, space)
  if (!worktree) throw new ToolError(`${pipe.unit} has no worktree.`)
  const port = readState(s.dir).worktrees[pipe.unit.includes('@') ? space : root]?.port
  const nodes = readState(s.dir).pipeRuns[runKey(pipe.id, pipe.unit)]?.nodes ?? pipe.nodes
  return { dir: s.dir, root, worktree, port, pipe: { id: pipe.id, name: pipe.name }, unit: pipe.unit, nodes, artifact: await artifactPath(s.dir, pipe.unit), space }
}

/**
 * A consolidated unit as one tree, for its first message (planning/conceptual/pipeline.md, The
 * first message is B-aide's: today's scoping case file, for every pipe): every node under the top
 * with its Answer in full and its dependencies inline, those outside `batch` marked as context,
 * then the top's ancestors' explanations.
 */
export async function unitTreeText(dir: string, top: string, batch: string[]): Promise<string> {
  const root = rootOf(top)
  const { tree } = parseTree(root, await readRootFiles(dir, root))
  const out: string[] = []
  const walk = (id: string, depth: number) => {
    const node = tree.nodes.get(id)
    if (!node) return
    const mark = batch.includes(id) ? '' : ' (context: already past this pipe)'
    out.push(`${'#'.repeat(Math.min(6, depth))} ${node.title} {#${id}}${mark}`)
    if (node.explanation.trim()) out.push(node.explanation.trim())
    if (node.dependsOn.length) out.push(`Depends on: ${node.dependsOn.map((d) => `[${tree.nodes.get(d)?.title ?? d}](${d})`).join(', ')}`)
    if (node.answer !== null) out.push(`**Answer:**\n\n${node.answer.trim() || '(empty)'}`)
    for (const child of node.children) walk(child, depth + 1)
  }
  walk(top, 1)
  const ancestors: string[] = []
  for (let at = parentOf(top); at; at = parentOf(at)) {
    const a = tree.nodes.get(at)
    if (a) ancestors.push(`## ${a.title} {#${at}}\n${a.explanation.trim()}`)
  }
  if (ancestors.length) out.push(`Ancestors, nearest first:\n\n${ancestors.join('\n\n')}`)
  return out.join('\n\n')
}

function commonTools(settings: PipeRunSettings): ToolDef[] {
  return [
    suggestChangeTool,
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
          ? 'Offers your work on this unit for the user’s approval. B-aide first runs this pipe’s mechanical rules on the worktree: if any fails, nothing is offered and the failures are this call’s result, for you to fix and offer again. Once they pass, B-aide commits the work as it stands, and the user Accepts it, which lands it, or Declines it with their words, which come back to you as your next message. Call it once you believe the work is done, then end your turn.'
          : 'Approves your work on this unit. B-aide first runs this pipe’s mechanical rules on the worktree: if any fails, nothing lands and the failures are this call’s result, for you to fix and offer again. Once they pass, B-aide commits the work as it stands and lands it at once, and the pipes after this one take it from there. Call it once the work is done, then end your turn.',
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
        if (settings.nodePipe) fail('Nothing was offered; ', await nodeOfferProblems(s.dir, pipe.unit))
        // Sign-off's agent: its verdict is the report's, and the user signs off or declines
        if (pipe.id === SIGN_OFF) {
          await signOffOffered(s.dir, rootOf(pipe.unit), summary)
          s.turn.offered = 'waiting'
          return 'Offered: your verdict is in Sign-off’s report, and the user signs off or declines. End your turn.'
        }
        // A unit's own worktree takes the endeavor tip in; then the pipe's mechanical rules, read now from complete's tip: a conflict or their failures are this call's result
        const result = await offerThrough(await exitRun(s), summary, agentName(sessionModel(s)), settings.approves, settings.nodePipe, await yourName(s.dir))
        if (result.kind === 'conflict') return result.text
        if (result.kind === 'confirm') {
          s.turn.offered = 'confirm'
          return `Your offer waits at a confirm step of ${result.rule} for the user: “${result.text}”. End your turn. If they Continue and every rule passes, your offer goes through; a failure, or their Abort, comes back to you as your next message.`
        }
        if (result.kind === 'failed') {
          if (result.escalated) s.turn.escalated = true
          return result.text
        }
        s.turn.offered = result.kind
        return result.message
      },
    },
    {
      name: 'throw_concern',
      description:
        'Pauses this run because something upstream is wrong, or asks the user. target "self" asks the user in this run’s own conversation. { pipe, nodes } names an earlier pipe and the nodes whose work by it is wrong: your reason opens that pipe’s conversation there, and its agent runs at once to settle it. Once it approves again, every pipe between it and yours redoes its work as a patch, and this run resumes with what changed. { pipe } with no nodes brings your reason as the input of a run of that pipe on this unit (a fix), whose approval makes nothing stale.',
      inputSchema: {
        type: 'object',
        properties: {
          target: {
            description: '"self" to ask the user here, or { "pipe": "<pipe id>", "nodes": ["<node id>", …] } (nodes optional).',
            anyOf: [
              { type: 'string', enum: ['self'] },
              { type: 'object', properties: { pipe: { type: 'string' }, nodes: { type: 'array', items: { type: 'string' } } }, required: ['pipe'] },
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
        const step = settings.snapshot.pipes[at]!
        const ids = cleanIds(nodes)
        for (const id of ids) if (!tree.nodes.has(id)) throw new ToolError(`No node ${id} in this root.`)
        if (step.appliesTo === 'node' && !ids.length) throw new ToolError(`${step.name} works on single nodes: name the nodes whose ${step.name} work is wrong.`)
        if (step.id === pipe.id) {
          // This pipe on other nodes: their conversations open, and this run carries on
          if (!settings.nodePipe) throw new ToolError(`That’s this pipe on this unit: use target "self" to ask the user.`)
          for (const id of ids) appendTurn(s.dir, tree, id, step.id, { name: 'Claude', text: reason })
          emit({ type: 'endeavor', project: s.dir, root: tree.rootId })
          return `Opened ${pipe.name}’s conversation on ${ids.join(', ')} with your reason; the user settles it there. Carry on here.`
        }
        const found = await concernUnits(s.dir, tree.rootId, step, ids, pipe.unit)
        if ('problem' in found) throw new ToolError(found.problem)
        // Escalation (decided 2026-12-10): concerns at the same pipe from this run, until its approval lands
        let count = 0
        updateState(s.dir, (st) => {
          const r = st.pipeRuns[runKey(pipe.id, pipe.unit)]
          if (!r) return
          r.concerns = { ...(r.concerns ?? {}), [step.id]: (r.concerns?.[step.id] ?? 0) + 1 }
          count = r.concerns[step.id]!
        })
        const escalated = count >= threshold()
        const where = ids.length ? ids.map((id) => tree.nodes.get(id)!.title).join(', ') : 'this unit'
        for (const unit of found.units) {
          appendTurn(s.dir, tree, unit, step.id, { name: 'Claude', text: `**Concern from ${pipe.name}${found.input ? '' : ` on ${where}`}:** ${reason}` })
          if (escalated) {
            appendTurn(s.dir, tree, unit, step.id, {
              name: 'B-aide',
              text: `${pipe.name} has sent work back to ${step.name} ${count} times on this unit, which reaches the escalation threshold, so ${step.name} doesn’t run on it by itself: it waits for your reply.`,
            })
          }
        }
        emit({ type: 'endeavor', project: s.dir, root: tree.rootId })
        s.turn.concern = { pipe: step.id, units: found.units, nodes: ids, reason, by: pipe.name, ...(found.input ? { input: true } : {}), pausedOn: ids[0] ?? unitTop(found.units[0]!), ...(escalated ? { escalated: true } : {}) } satisfies ThrownConcern
        return `Thrown at ${step.name} on ${where}. This run pauses with its work kept; once ${step.name} approves again and the pipes between have redone their work, it resumes with what changed. End your turn.`
      },
    },
  ]
}

/**
 * `history`: a node's earlier conversation with a pipe, as it stood when an approval closed it.
 * Node pipes and consolidated pipes get it (decided 2026-12-08 and 2026-12-09); a consolidated
 * pipe names which pipe's conversation, the first pipe's by default (how an Answer was reached).
 */
function historyTool(settings: PipeRunSettings): ToolDef {
  const firstPipe = settings.snapshot.pipes[0]!.id
  return {
    name: 'history',
    description:
      'Returns how a node’s approved work was reached in a pipe: the full conversation as it stood just before an approval closed it. Use it when the reasons behind a decision matter to the one in front of you.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The node.' },
        pipe: { type: 'string', description: settings.nodePipe ? 'Which pipe’s conversation; this pipe’s by default.' : `Which pipe’s conversation; ${firstPipe} by default.` },
        back: { type: 'integer', description: 'Which closed conversation: 1 is the most recent, 2 the one before, and so on.', default: 1 },
      },
      required: ['id'],
    },
    run: async (s, args) => {
      fail('', checkFields('history', args, { id: 'string', pipe: 'string?', back: 'int?' }))
      const own = pipeOf(s)
      const id = args.id as string
      const { node } = await nodeOrError(s.dir, id)
      const pipeId = (args.pipe as string | undefined) ?? (settings.nodePipe ? own.id : firstPipe)
      const pipe = settings.snapshot.pipes.find((p) => p.id === pipeId)
      if (!pipe) throw new ToolError(`No pipe ${pipeId} in this root’s pipeline. Its pipes: ${settings.snapshot.pipes.map((p) => p.id).join(', ')}.`)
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
  }
}

function nodeTools(settings: PipeRunSettings): ToolDef[] {
  const firstPipe = settings.snapshot.pipes[0]!.id
  return [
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

/**
 * `suggest_change` (planning/pipeline-build.md, Agent tools; replaces `suggest_rule`): a proposal
 * to change a rule or a pipe, which waits on the unit's card for your Accept or Dismiss. Only you
 * start the legislator or the plumber: a check is never loosened by the session it checks.
 */
export const suggestChangeTool: ToolDef = {
  name: 'suggest_change',
  description:
    'Suggests a change to one of the project’s rules (kind "rule") or to a pipe (kind "pipe"), for the user to accept or dismiss. Use it when a rule or pipe gets in the way of good work, is missing something, or is wrong; it never changes anything by itself, and your run carries on. Leave out name to suggest a new rule.',
  inputSchema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['rule', 'pipe'], description: '"rule" for a rule (the legislator’s), "pipe" for a pipe’s prompt, tools or settings (the plumber’s).' },
      name: { type: 'string', description: 'The rule’s name or the pipe’s ID. Leave out for a new rule.' },
      proposal: { type: 'string', description: 'What to change and why, with the case that showed it: what happened in this run, file and line where it helps.' },
    },
    required: ['kind', 'proposal'],
  },
  run: async (s, args) => {
    fail('', checkFields('suggest_change', args, { kind: 'string', name: 'string?', proposal: 'string' }))
    const kind = args.kind as string
    if (kind !== 'rule' && kind !== 'pipe') throw new ToolError('kind is "rule" or "pipe".')
    if (kind === 'pipe' && !args.name) throw new ToolError('Name the pipe (its ID) a pipe suggestion is for.')
    const proposal = String(args.proposal).trim()
    if (!proposal) throw new ToolError('Say what to change and why.')
    const pipe = pipeOf(s)
    const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined
    const id = randomSegment() + randomSegment()
    updateState(s.dir, (st) => {
      st.suggestions.push({ id, kind, ...(name ? { name } : {}), proposal, pipe: pipe.id, unit: pipe.unit, state: 'open', at: new Date().toISOString() })
    })
    const what = kind === 'rule' ? (name ? `rule \`${name}\`` : 'a new rule') : `pipe \`${name}\``
    try {
      const files = await readRootFiles(s.dir, rootOf(pipe.unit))
      appendTurn(s.dir, parseTree(rootOf(pipe.unit), files).tree, pipe.unit, pipe.id, { name: 'B-aide', text: `${pipe.name} suggested a change to ${what}:\n\n${proposal}\n\nIt waits on the card for your Accept or Dismiss.` })
    } catch {
      // No conversation to note it in: the card still shows it
    }
    emit({ type: 'endeavor', project: s.dir, root: rootOf(pipe.unit) })
    return `Your suggestion for ${what} is on the card, for ${await yourName(s.dir)} to accept or dismiss. It changes nothing now: carry on with your work.`
  },
}

/** Every tool a run of this pipe gets, by where the pipe sits. */
export const pipeTools = (settings: PipeRunSettings): ToolDef[] => [
  ...commonTools(settings),
  ...(settings.nodePipe || settings.consolidated ? [historyTool(settings)] : []),
  ...(settings.nodePipe ? nodeTools(settings) : []),
]

