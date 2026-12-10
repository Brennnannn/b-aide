import { git, gitMaybe, lines, showFile } from '../git'
import { parseTree, rootOf, type EndNode, type Tree } from '../endeavors/format'
import { approvalsOn, stateBranch } from '../endeavors/states'
import { conversationPath, endeavorBranch, ENDEAVORS_DIR } from '../endeavors/store'

/**
 * What changed upstream, for a redo and a resumed thrower (planning/conceptual/pipeline.md,
 * Resuming after a concern; planning/pipeline-build.md, chunk 7): each node's diff between two
 * commits of the endeavor branch, an artifact file's diff, and the conversation a concern was
 * settled in, as its approval closed it.
 */

/** A root's files (name → content) as `rev` holds them. */
async function rootFilesAt(dir: string, root: string, rev: string): Promise<Record<string, string>> {
  const folder = `${ENDEAVORS_DIR}/${root}`
  const names = lines(await gitMaybe(dir, ['ls-tree', '--name-only', `${rev}:${folder}`]))
  const files: Record<string, string> = {}
  for (const name of names) if (name.endsWith('.md')) files[name] = (await showFile(dir, rev, `${folder}/${name}`)) ?? ''
  return files
}

export async function treeAt(dir: string, root: string, rev: string): Promise<Tree> {
  return parseTree(root, await rootFilesAt(dir, root, rev)).tree
}

/** A node as one block of text, for diffing: what a pipe builds from. */
function nodeText(node: EndNode, tree: Tree): string {
  const out = [`# ${node.title}`, '', node.explanation.trim()]
  if (node.dependsOn.length) out.push('', `Depends on: ${node.dependsOn.map((d) => tree.nodes.get(d)?.title ?? d).join(', ')}`)
  if (node.answer !== null) out.push('', '## Answer', '', node.answer.trim())
  if (node.children.length) out.push('', '## Sections', '', ...node.children.map((c) => `- ${tree.nodes.get(c)?.title ?? c} (${c})`))
  return out.join('\n') + '\n'
}

/** A unified diff of two texts, hunks only. */
async function textDiff(dir: string, before: string, after: string): Promise<string> {
  const a = (await git(dir, ['hash-object', '-w', '--stdin'], { input: before })).trim()
  const b = (await git(dir, ['hash-object', '-w', '--stdin'], { input: after })).trim()
  const out = (await gitMaybe(dir, ['diff', '--no-color', '-U3', a, b])) ?? ''
  const at = out.indexOf('@@')
  return at < 0 ? '' : out.slice(at).trimEnd()
}

const fence = (text: string) => '```diff\n' + text + '\n```'

/**
 * Every node of `nodes` (and any new under them) whose text changed between `from` and `to`,
 * as diffs; new nodes in full, deleted ones named. Empty when nothing changed.
 */
export async function nodeChanges(dir: string, root: string, from: string, to: string, nodes: string[]): Promise<string> {
  const before = await treeAt(dir, root, from)
  const after = await treeAt(dir, root, to)
  const ids = new Set(nodes)
  // Nodes made under them since (a Split's children)
  for (const id of after.nodes.keys()) if (!before.nodes.has(id) && nodes.some((n) => id.startsWith(n + '.'))) ids.add(id)
  const out: string[] = []
  for (const id of ids) {
    const was = before.nodes.get(id)
    const is = after.nodes.get(id)
    if (!was && is) out.push(`**New: ${is.title}** (${id})\n\n${nodeText(is, after)}`)
    else if (was && !is) out.push(`**Deleted: ${was.title}** (${id})`)
    else if (was && is) {
      const diff = await textDiff(dir, nodeText(was, before), nodeText(is, after))
      if (diff) out.push(`**Changed: ${is.title}** (${id})\n\n${fence(diff)}`)
    }
  }
  return out.join('\n\n')
}

/** A file's diff between two commits (repo-relative path), or '' when it's the same. */
export async function fileChange(dir: string, from: string, to: string, file: string): Promise<string> {
  const before = (await showFile(dir, from, file)) ?? ''
  const after = (await showFile(dir, to, file)) ?? ''
  if (before === after) return ''
  if (!before) return `**New: \`${file}\`**\n\n${after}`
  const diff = await textDiff(dir, before, after)
  return diff ? `**Changed: \`${file}\`**\n\n${fence(diff)}` : ''
}

/** The conversation of `pipe` on `unit` as the latest approval since `since` closed it, or null. */
export async function closedConversation(dir: string, unit: string, pipe: string, since: string): Promise<string | null> {
  const { rel } = conversationPath(dir, unit, pipe)
  const closing = lines(await gitMaybe(dir, ['log', '--format=%H', '--diff-filter=D', `${since}..${endeavorBranch(rootOf(unit))}`, '--', rel]))[0]
  return closing ? await showFile(dir, `${closing}^`, rel) : null
}

/**
 * Where a concern at `target` runs to be settled (decided 2026-12-10): on each named node for a
 * node pipe; on the consolidated unit that holds the named nodes (their latest approval by it)
 * otherwise; or, naming no node, on the thrower's own unit with the concern as its own input.
 */
export async function concernUnits(dir: string, root: string, target: { id: string; appliesTo: string }, nodes: string[], throwerUnit: string): Promise<{ units: string[]; input: boolean } | { problem: string }> {
  if (!nodes.length) return { units: [throwerUnit], input: true }
  if (target.appliesTo === 'node') return { units: nodes, input: false }
  const approvals = await approvalsOn(dir, await stateBranch(dir, root), root)
  const units = new Set<string>()
  for (const n of nodes) {
    const approval = approvals.find((a) => a.pipe === target.id && a.nodes.includes(n))
    if (!approval) return { problem: `${target.id} hasn't approved ${n}, so there's no work of it there to be wrong.` }
    units.add(approval.unit)
  }
  return { units: [...units], input: false }
}

/** A concern as `throw_concern` (or your Decline of an agentless pipe) hands it to the runner: what the thrower pauses on. */
export type ThrownConcern = {
  /** The target pipe. */
  pipe: string
  units: string[]
  nodes: string[]
  reason: string
  /** Who threw it, as the target's message says: the thrower pipe's name, or you declining it. */
  by: string
  input?: boolean
  pausedOn: string
  /** The count reached the escalation threshold: the target waits on you instead of running. */
  escalated?: boolean
}
