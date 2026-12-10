import { randomBytes } from 'node:crypto'
import { parentOf, rootOf, type EndNode, type Tree } from '../endeavors/format'
import { loadTree } from '../endeavors/store'
import { ToolError } from './sessions'

/**
 * Checks shared by B-aide's agent tools. Claude Code doesn't check calls against a tool's
 * schema, so each tool checks its own arguments and says what's wrong in words the agent can act on.
 */

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*(\.[0-9a-f]{5})*$/

/** Loads a node's tree and the node, or says where the nearest existing ancestor is. */
export async function nodeOrError(dir: string, id: unknown): Promise<{ tree: Tree; node: EndNode }> {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new ToolError(`"${String(id)}" isn't a node ID. IDs look like checkout.4f1a2.b7d05.`)
  const { tree } = await loadTree(dir, rootOf(id))
  const node = tree.nodes.get(id)
  if (node) return { tree, node }
  let at = parentOf(id)
  while (at && !tree.nodes.has(at)) at = parentOf(at)
  throw new ToolError(at ? `No node ${id}. Its nearest existing ancestor is ${at}.` : `No node ${id}, and no root endeavor ${rootOf(id)}.`)
}

/** Headings are reserved for the design's nodes: an agent's headings become bold lines. */
export const headingsToBold = (text: string) => text.replace(/^#{1,6}\s+(.*)$/gm, '**$1**').replace(/[ \t]+$/gm, '').trim()

export function checkFields(tool: string, args: Record<string, unknown>, fields: Record<string, 'string' | 'string?' | 'ids?' | 'int?' | 'strings?' | 'any?'>) {
  const problems: string[] = []
  for (const key of Object.keys(args)) if (!(key in fields)) problems.push(`${tool}: ${key} isn't a parameter.`)
  for (const [key, kind] of Object.entries(fields)) {
    const value = args[key]
    if (value === undefined || value === null) {
      if (!kind.endsWith('?')) problems.push(`${tool}: ${key} is missing.`)
      continue
    }
    if ((kind === 'string' || kind === 'string?') && typeof value !== 'string') problems.push(`${tool}: ${key} should be a string.`)
    if (kind === 'strings?' && (!Array.isArray(value) || value.some((v) => typeof v !== 'string'))) problems.push(`${tool}: ${key} should be a list of strings.`)
    if (kind === 'ids?' && (!Array.isArray(value) || value.some((v) => typeof v !== 'string'))) problems.push(`${tool}: ${key} should be a list of node IDs.`)
    if (kind === 'int?' && (typeof value !== 'number' || !Number.isInteger(value) || value < 1)) problems.push(`${tool}: ${key} should be a whole number from 1.`)
  }
  return problems
}

/** Throws the problems as one error, headed by what didn't happen. */
export const fail = (heading: string, problems: string[]) => {
  if (!problems.length) return
  throw new ToolError(problems.length === 1 && !heading ? problems[0]! : `${heading}${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `- ${p}`).join('\n')}`)
}

export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length

export const cleanIds = (ids: unknown) => [...new Set((ids as string[] | undefined) ?? [])].map((s) => s.trim())

export const randomSegment = () => randomBytes(3).toString('hex').slice(0, 5)

/** `depends_on` problems for a node: unknown IDs, itself or its line, and cycles. */
export async function dependsProblems(dir: string, tree: Tree, id: string, ids: string[]): Promise<string[]> {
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
