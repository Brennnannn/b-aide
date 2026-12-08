import { emit } from '../events'
import { parentOf, rootOf, summaryOf, type Tree } from '../endeavors/format'
import { legacyStates, type LegacyState } from '../endeavors/legacy-states'
import { readSnapshot } from '../endeavors/states'
import { appendTurn, readRootFiles } from '../endeavors/store'
import { checkFields, fail, headingsToBold, nodeOrError } from './tool-checks'
import { ToolError, type LiveSession, type ToolDef } from './sessions'

/**
 * Today's scoping session's `breadcrumb` and `reopen`, with the old chain's node states, kept only
 * until chunk 6 of planning/pipeline-build.md ports Scope onto the pipe runner; delete this file
 * with `scoping.ts`. Pipes have their own tools in `server/pipeline/tools.ts`.
 */

/** The status line under a node's heading (tools.md, breadcrumb); none for a sectioned node. */
export function statusLine(state: LegacyState | undefined) {
  if (!state || state === 'sectioned') return null
  return state === 'solved' ? 'to build (new)' : state === 'stale' ? 'to build (stale)' : state
}

/** A node in full, then its ancestors' explanations, nearest first (planning/language.md, Breadcrumb read). */
export function legacyBreadcrumb(tree: Tree, id: string, states: Map<string, LegacyState>): string {
  const node = tree.nodes.get(id)!
  const out: string[] = [`# ${node.title} {#${id}}`]
  const status = statusLine(states.get(id))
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

export function breadcrumbTool(): ToolDef {
  return {
    name: 'breadcrumb',
    description: 'Returns a node in full, with its explanation and its Answer or Sections, plus the explanations of its ancestors up to the root.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The node’s ID, e.g. checkout.4f1a2.b7d05.' } }, required: ['id'] },
    run: async (s, args) => {
      fail('', checkFields('breadcrumb', args, { id: 'string' }))
      const { tree } = await nodeOrError(s.dir, args.id)
      const states = await legacyStates(s.dir, tree.rootId, tree, await readRootFiles(s.dir, tree.rootId))
      return legacyBreadcrumb(tree, args.id as string, states)
    },
  }
}

/**
 * `reopen`: `reason` becomes the next turn of the node's conversation with the root's first pipe
 * (the pipe that designs nodes). `after` does what reopening means for scoping: it cancels the build.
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
      const { snapshot } = await readSnapshot(s.dir, tree.rootId, tree.nodes.get(tree.rootId)?.pipeline)
      const first = snapshot?.pipes[0]?.id
      if (!first) throw new ToolError('This root has no pipeline, so there is no Dialogue to reopen.')
      appendTurn(s.dir, tree, args.id as string, first, { name: 'Claude', text: reason })
      after?.(s, args.id as string)
      emit({ type: 'endeavor', project: s.dir, root: rootOf(args.id as string) })
      return result(args.id as string)
    },
  }
}
