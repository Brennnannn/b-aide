/**
 * The endeavor file format (planning/language.md, File format, Splitting): parsing a root's
 * files into one tree, and rendering the tree back into files, with code deciding where to split.
 * Pure: no filesystem or git here.
 */

/** One endeavor node. A node has a Solution (`answer`, possibly `null` while it's discussed) *or* `children`. */
export type EndNode = {
  id: string
  title: string
  /** The body under its heading, without the `Depends on:` line. Its first sentence is its summary. */
  explanation: string
  dependsOn: string[]
  /** The Solution heading's body; `null` when the node has no Solution heading. */
  answer: string | null
  /** Child IDs in Sections order. */
  children: string[]
  /** Root only: the publish rule picked when it was created. */
  publish?: string
  /** Root only: the pipeline it runs, `b-aide/pipelines/<id>.md` (its snapshot is the copy on its endeavor branch). */
  pipeline?: string
}

export type Tree = { rootId: string; nodes: Map<string, EndNode> }

/** Each file's own content stays under this many tokens (a program constant, not a setting). */
export const SPLIT_BUDGET_TOKENS = 3000
/** Merge a split child back only when everything fits under this share of the budget (hysteresis). */
const MERGE_SHARE = 0.25
/** Headings stop at H6. */
const MAX_HEADING = 6

export const estimateTokens = (text: string) => Math.ceil(text.length / 4)

export const parentOf = (id: string) => {
  const dot = id.lastIndexOf('.')
  return dot < 0 ? null : id.slice(0, dot)
}
export const depthOf = (id: string) => id.split('.').length - 1
/** A node's or unit's root: a consolidated unit (`<top>@<pipe>`) is its top node's. */
export const rootOf = (id: string) => id.split('@')[0]!.split('.')[0]!

/** The first sentence of an explanation, for listings (keep it under ~25 words). */
export function summaryOf(explanation: string) {
  const text = explanation.replace(/\s+/g, ' ').trim()
  const match = text.match(/^.+?[.!?](?=\s|$)/)
  return (match ? match[0] : text).trim()
}

export const fileName = (id: string) => `${id}.md`
/** A run's conversation (planning/pipeline-build.md, Units, artifacts and conversations): `<unit>.<pipe id>.dialogue.md`. */
export const conversationFileName = (unit: string, pipe: string) => `${unit}.${pipe}.dialogue.md`
/** A consolidation's artifact (planning/pipeline-build.md, Units, artifacts and conversations): `<top node id>.<pipe id>.md` beside the top node's file. */
export const artifactFileName = (unit: string) => {
  const [top, pipe] = unit.split('@')
  return `${top}.${pipe}.md`
}
/**
 * Whether a file in a root's folder holds nodes: not a conversation, and not a consolidation's
 * artifact. A node file is `<root>.md` or `<id>.md` whose last segment is a child's 5 hex
 * characters; an artifact's last segment is a pipe ID. (A pipe whose ID is 5 hex characters
 * would read as a node file.)
 */
export function isNodeFile(file: string): boolean {
  if (!file.endsWith('.md') || file.endsWith('.dialogue.md')) return false
  const segments = file.slice(0, -3).split('.')
  return segments.length === 1 || /^[0-9a-f]{5}$/.test(segments[segments.length - 1]!)
}

const HEADING = /^(#{1,6})\s+(.*?)\s*$/
const ID_TAG = /\s*\{#([a-z0-9][a-z0-9.-]*)\}\s*$/
const STUB = /^→\s*\[[^\]]*\]\(([^)]+)\.md\)/
const DEPENDS = /^Depends on:\s*(.*)$/
const LINK_TARGET = /\]\(([^)\s]+)\)/g

/** Splits frontmatter (`key: value` lines) from the rest. */
function splitFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { meta: {}, body: text }
  const meta: Record<string, string> = {}
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (kv) meta[kv[1]!] = kv[2]!.trim()
  }
  return { meta, body: text.slice(match[0].length) }
}

type Block = { heading: { level: number; text: string } | null; lines: string[] }

/** Breaks a file's body into heading blocks, ignoring `#` lines inside fenced code. */
function blocks(body: string): Block[] {
  const out: Block[] = [{ heading: null, lines: [] }]
  let fence: string | null = null
  for (const line of body.split(/\r?\n/)) {
    const fenceMatch = line.match(/^\s*(```+|~~~+)/)
    if (fenceMatch) fence = fence === null ? fenceMatch[1]! : line.trim().startsWith(fence) ? null : fence
    const heading = fence === null && !fenceMatch ? line.match(HEADING) : null
    if (heading) out.push({ heading: { level: heading[1]!.length, text: heading[2]! }, lines: [] })
    else out[out.length - 1]!.lines.push(line)
  }
  return out
}

const trimBlank = (lines: string[]) => {
  let start = 0
  let end = lines.length
  while (start < end && !lines[start]!.trim()) start++
  while (end > start && !lines[end - 1]!.trim()) end--
  return lines.slice(start, end)
}

/** IDs linked from a `Depends on:` line. */
const dependsTargets = (rest: string) => [...rest.matchAll(LINK_TARGET)].map((m) => m[1]!.replace(/\.md$/, ''))

export type ParseProblem = { file: string; message: string }

/**
 * Parses every file of one root endeavor (name → content; dialogue and plan files are ignored)
 * into a tree. A child heading followed by a stub is filled in from the child's own file.
 */
export function parseTree(rootId: string, files: Record<string, string>): { tree: Tree; problems: ParseProblem[] } {
  const nodes = new Map<string, EndNode>()
  const problems: ParseProblem[] = []
  const order = new Map<string, string[]>()

  for (const [file, text] of Object.entries(files)) {
    if (!isNodeFile(file)) continue
    const { meta, body } = splitFrontmatter(text)
    let lastEndeavor: string | undefined
    for (const block of blocks(body)) {
      if (!block.heading) continue
      const { text: headingText } = block.heading
      const idMatch = headingText.match(ID_TAG)
      const lines = trimBlank(block.lines)
      if (!idMatch) {
        if (headingText.trim() !== 'Solution') {
          problems.push({ file, message: `Heading "${headingText}" has no {#id}.` })
          continue
        }
        // The Solution belongs to the endeavor heading just before it
        const owner = lastEndeavor
        if (!owner) problems.push({ file, message: 'A Solution heading with no endeavor above it.' })
        else ensure(owner).answer = lines.join('\n')
        continue
      }
      const id = idMatch[1]!
      const title = headingText.slice(0, idMatch.index).trim()
      lastEndeavor = id
      const node = ensure(id)
      node.title = title
      const parent = parentOf(id)
      if (parent) {
        const siblings = order.get(parent) ?? []
        if (!siblings.includes(id)) siblings.push(id)
        order.set(parent, siblings)
      }
      // A stub means the node's content is in its own file
      if (lines[0] && STUB.test(lines[0])) continue
      const explanation: string[] = []
      for (const line of lines) {
        const depends = line.match(DEPENDS)
        if (depends) node.dependsOn = dependsTargets(depends[1]!)
        else explanation.push(line)
      }
      node.explanation = trimBlank(explanation).join('\n')
      if (id === rootId && meta.publish) node.publish = meta.publish
      if (id === rootId && meta.pipeline) node.pipeline = meta.pipeline
    }
    if (meta.id === rootId && meta.publish && nodes.has(rootId)) nodes.get(rootId)!.publish = meta.publish
    if (meta.id === rootId && meta.pipeline && nodes.has(rootId)) nodes.get(rootId)!.pipeline = meta.pipeline
  }

  for (const [parent, children] of order) {
    const node = nodes.get(parent)
    if (node) node.children = children
    else problems.push({ file: fileName(parent), message: `Children of ${parent}, which wasn't found.` })
  }
  if (!nodes.has(rootId)) problems.push({ file: fileName(rootId), message: `The root ${rootId} wasn't found.` })
  return { tree: { rootId, nodes }, problems }

  function ensure(id: string) {
    let node = nodes.get(id)
    if (!node) {
      node = { id, title: id, explanation: '', dependsOn: [], answer: null, children: [] }
      nodes.set(id, node)
    }
    return node
  }
}

/** Where each node's own text is written: the IDs that have a file of their own. */
export type Layout = Set<string>

/** The `Depends on:` line, written by code in one format. */
function dependsLine(tree: Tree, ids: string[]) {
  if (!ids.length) return ''
  return `Depends on: ${ids.map((id) => `[${tree.nodes.get(id)?.title ?? id}](${id})`).join(', ')}`
}

/** A node's own block (heading, explanation, Depends on, Solution), at heading level `level`. */
function nodeBlock(tree: Tree, node: EndNode, level: number) {
  const parts = [`${'#'.repeat(level)} ${node.title} {#${node.id}}`]
  const body = [node.explanation.trim(), dependsLine(tree, node.dependsOn)].filter(Boolean).join('\n')
  if (body) parts.push(body)
  const head = parts.join('\n')
  if (node.answer === null) return head
  return `${head}\n\n${'#'.repeat(level + 1)} Solution${node.answer.trim() ? `\n${node.answer.trim()}` : ''}`
}

const stubBlock = (node: EndNode, level: number) => `${'#'.repeat(level)} ${node.title} {#${node.id}}\n→ [${node.id}](${fileName(node.id)}): ${summaryOf(node.explanation)}`

/** The file a node's text is in: its own, or its nearest split ancestor's. */
export function fileOf(layout: Layout, id: string): string {
  let at: string | null = id
  while (at && !layout.has(at)) at = parentOf(at)
  return at ?? id
}

/** The text of the file headed by `fileId`, given the layout. */
export function renderFile(tree: Tree, layout: Layout, fileId: string): string {
  const head = tree.nodes.get(fileId)!
  const out: string[] = []
  const meta = [`id: ${fileId}`, ...(fileId === tree.rootId && head.publish ? [`publish: ${head.publish}`] : []), ...(fileId === tree.rootId && head.pipeline ? [`pipeline: ${head.pipeline}`] : [])]
  out.push(`---\n${meta.join('\n')}\n---`)
  const parent = parentOf(fileId)
  if (parent) {
    const parentNode = tree.nodes.get(parent)
    out.push(`↑ [${parentNode?.title ?? parent}](${fileName(fileOf(layout, parent))})`)
  }
  const walk = (node: EndNode, level: number) => {
    out.push(nodeBlock(tree, node, level))
    for (const childId of node.children) {
      const child = tree.nodes.get(childId)
      if (!child) continue
      if (layout.has(childId)) out.push(stubBlock(child, level + 1))
      else walk(child, level + 1)
    }
  }
  walk(head, 1)
  return out.join('\n\n') + '\n'
}

/** Tokens of a node's own text plus its inline descendants', given the layout. */
function inlineTokens(tree: Tree, layout: Layout, id: string, level: number): number {
  const node = tree.nodes.get(id)
  if (!node) return 0
  let total = estimateTokens(nodeBlock(tree, node, level))
  for (const child of node.children) total += layout.has(child) ? estimateTokens(stubBlock(tree.nodes.get(child)!, level + 1)) : inlineTokens(tree, layout, child, level + 1)
  return total
}

/**
 * Decides which nodes get their own file (planning/language.md, Splitting): starting from the
 * current layout, merge split children back where everything would fit under a quarter of the
 * budget, then split each file over budget by moving out its largest inline child subtree, and
 * split out any node that would need a heading deeper than H6.
 */
export function computeLayout(tree: Tree, current: Layout, budget = SPLIT_BUDGET_TOKENS): Layout {
  const layout: Layout = new Set([tree.rootId, ...[...current].filter((id) => tree.nodes.has(id))])
  const levelIn = (id: string) => depthOf(id) - depthOf(fileOf(layout, id)) + 1

  // Merge back, deepest first
  for (const id of [...layout].filter((id) => id !== tree.rootId).sort((a, b) => depthOf(b) - depthOf(a))) {
    layout.delete(id)
    const host = fileOf(layout, id)
    const fitsDepth = maxInlineDepth(tree, layout, host) <= MAX_HEADING
    if (!fitsDepth || inlineTokens(tree, layout, host, 1) >= budget * MERGE_SHARE) layout.add(id)
  }

  // Split what's too deep
  for (const id of tree.nodes.keys()) if (levelIn(id) > MAX_HEADING - 1 && !layout.has(id)) layout.add(id)

  // Split what's too big
  for (let changed = true; changed; ) {
    changed = false
    for (const fileId of [...layout]) {
      while (inlineTokens(tree, layout, fileId, 1) > budget) {
        const candidates = inlineDescendants(tree, layout, fileId).filter((id) => id !== fileId)
        if (!candidates.length) break
        const largest = candidates.reduce((a, b) => (inlineTokens(tree, layout, a, levelIn(a)) >= inlineTokens(tree, layout, b, levelIn(b)) ? a : b))
        layout.add(largest)
        changed = true
      }
    }
  }
  return layout

  function maxInlineDepth(t: Tree, l: Layout, fileId: string) {
    return Math.max(...inlineDescendants(t, l, fileId).map((id) => depthOf(id) - depthOf(fileId) + 2))
  }
}

/** The nodes written inline in `fileId`'s file, itself included. */
function inlineDescendants(tree: Tree, layout: Layout, fileId: string): string[] {
  const out: string[] = []
  const walk = (id: string) => {
    out.push(id)
    for (const child of tree.nodes.get(id)?.children ?? []) if (!layout.has(child)) walk(child)
  }
  walk(fileId)
  return out
}

/** Every file of a root endeavor, name → content, for the layout. */
export function renderTree(tree: Tree, layout: Layout): Record<string, string> {
  return Object.fromEntries([...layout].map((id) => [fileName(id), renderFile(tree, layout, id)]))
}

/** The current layout read back from a root's file names. */
export function layoutFromFiles(files: string[]): Layout {
  return new Set(files.filter(isNodeFile).map((f) => f.slice(0, -3)))
}
