/**
 * The build plan file, `<id>.build.md` (planning/agents.md, Scoping session: the plan file): the
 * only record of a plan. Code renders it from what `submit_plan` passes and parses it back
 * whenever it needs that data again, so the renderer and the parser change together. Also the
 * small pieces both need: globs, what changed between versions, and the Order lines. Pure: no
 * filesystem or git here.
 */

export type ReuseEntry = { path: string; use: string }

/** One task's entry as the file holds it. `rules` includes the ones its files brought; `tools` comes from the rules. */
export type PlanTaskEntry = {
  n: number
  id: string
  nodes: { id: string; title: string }[]
  files: string[]
  rules: string[]
  tools: string[]
  /** Task numbers it waits for, only as the session set them. */
  after: number[]
  goal: string
  reuse: ReuseEntry[]
  done: string
}

/** One revision round in the Versions block. */
export type PlanRound = { from: number; to: number; feedback?: { name: string; text: string }; prompt?: string; response?: string; changes: string[] }

export type PlanDoc = {
  /** The target node's ID; the plan's own is `<id>.build`. */
  id: string
  /** The endeavor branch's commit when the brief was assembled. */
  base: string
  title: string
  /** The file the target's text is in, for the parent link. */
  nodeFile: string
  /** The endeavor's summary. */
  goal: string
  approach: string
  /** Rendered from the tasks; read back only for display. */
  order: string[]
  tasks: PlanTaskEntry[]
  rounds: PlanRound[]
}

/** `submit_plan`'s shape: tasks by position, `after` as positions, rules as the session chose them. */
export type SubmittedPlan = {
  approach: string
  tasks: { nodes: string[]; after?: number[]; files: string[]; rules?: string[]; goal: string; reuse?: ReuseEntry[]; done: string }[]
  response?: string
}

export const planId = (id: string) => `${id}.build`
export const planFileName = (id: string) => `${id}.build.md`
export const taskId = (id: string, n: number) => `${id}.build.${n}`
/** The plan's current version: 1, plus one per round. */
export const versionOf = (doc: PlanDoc) => doc.rounds.length + 1

// ---- Globs ----

const GLOB_CHARS = /[*?[\]{}]/

/**
 * A glob as a regular expression over repo-relative paths (`**`, `*`, `?`, `[...]`, `{a,b}`), or
 * `null` when it isn't a valid pattern. A plain path also matches everything under it, so a
 * folder named without a glob covers its files.
 */
export function globToRegex(glob: string): RegExp | null {
  let re = ''
  let braces = 0
  for (let i = 0; i < glob.length; ) {
    const c = glob[i]!
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?'
          i += 3
        } else {
          re += '.*'
          i += 2
        }
      } else {
        re += '[^/]*'
        i++
      }
    } else if (c === '?') {
      re += '[^/]'
      i++
    } else if (c === '[') {
      const end = glob.indexOf(']', i + 2)
      if (end < 0) return null
      let cls = glob.slice(i + 1, end)
      if (cls.startsWith('!')) cls = '^' + cls.slice(1)
      re += `[${cls.replace(/\\/g, '\\\\')}]`
      i = end + 1
    } else if (c === '{') {
      braces++
      re += '(?:'
      i++
    } else if (c === '}') {
      if (!braces) return null
      braces--
      re += ')'
      i++
    } else if (c === ',' && braces) {
      re += '|'
      i++
    } else if (c === ']') return null
    else {
      re += c.replace(/[.+^$()|\\]/g, '\\$&')
      i++
    }
  }
  if (braces) return null
  if (!GLOB_CHARS.test(glob)) re += '(?:/.*)?'
  try {
    return new RegExp(`^${re}$`)
  } catch {
    return null
  }
}

/** A path the glob matches, made by filling each wildcard with something plain. */
function sampleOf(glob: string) {
  return glob
    .replace(/\*\*\//g, '')
    .replace(/\*\*/g, 'x')
    .replace(/\*/g, 'x')
    .replace(/\?/g, 'x')
    .replace(/\[!?([^\]])[^\]]*\]/g, '$1')
    .replace(/\{([^,}]*)[^}]*\}/g, '$1')
}

/** The plain folders a glob starts with: `server/refunds/**` → `server/refunds/`. */
function staticPrefix(glob: string) {
  const at = glob.search(GLOB_CHARS)
  const head = at < 0 ? glob : glob.slice(0, at)
  return head.slice(0, head.lastIndexOf('/') + 1)
}

/**
 * Whether two globs can name the same file: either matches a plain instance of the other, a
 * repo file matches both, or both are recursive in nested folders. Leans towards yes:
 * a false yes only runs two tasks one after the other, or loads one rule too many.
 */
export function globsOverlap(a: string, b: string, repoFiles: string[] = []): boolean {
  const ra = globToRegex(a)
  const rb = globToRegex(b)
  if (!ra || !rb) return false
  if (ra.test(sampleOf(b)) || rb.test(sampleOf(a))) return true
  if (repoFiles.some((f) => ra.test(f) && rb.test(f))) return true
  // Two recursive patterns whose folders nest can name the same file, whatever their names
  const pa = staticPrefix(a)
  const pb = staticPrefix(b)
  return a.includes('**') && b.includes('**') && (pa.startsWith(pb) || pb.startsWith(pa))
}

/** Whether a glob covers every file, so a task with it would run alone and load every rule. */
export function coversEverything(glob: string) {
  const re = globToRegex(glob)
  return Boolean(re && ['package.json', 'src/index.ts', 'a/b/c/d.md', '.env.example'].every((f) => re.test(f)))
}

// ---- Rendering ----

const list = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
const code = (items: string[]) => items.map((f) => `\`${f}\``).join(', ')
const titles = (task: PlanTaskEntry) => task.nodes.map((n) => n.title).join(', ')
/** Prose fields never carry headings: they'd break the file's structure. */
export const plainProse = (text: string) => text.replace(/^#{1,6}\s+(.*)$/gm, '**$1**').replace(/[ \t]+$/gm, '').trim()

/** What each task builds, for its "Other tasks build" line. */
function othersLine(doc: PlanDoc, task: PlanTaskEntry) {
  const others = doc.tasks.filter((t) => t.id !== task.id)
  return others.length ? `${others.map((t) => `${titles(t)} (task ${t.n})`).join(', ')}.` : 'nothing else; this is the only task.'
}

function renderTask(doc: PlanDoc, task: PlanTaskEntry) {
  const out = [
    [
      `## Task ${task.n}: ${titles(task)} {#${task.id}}`,
      `**Builds:** ${task.nodes.map((n) => `[${n.title}](${n.id})`).join(', ')}`,
      `**Files:** ${code(task.files)}`,
      `**Rules:** ${task.rules.join(', ') || 'none'}${task.tools.length ? ` · **Tools:** ${task.tools.join(', ')}` : ''}`,
      ...(task.after.length ? [`**After:** ${task.after.map((n) => `task ${n}`).join(', ')}`] : []),
    ].join('\n'),
    `**Goal:** ${task.goal}`,
  ]
  if (task.reuse.length) out.push(`**Reuse:**\n${task.reuse.map((r) => `- \`${r.path}\`: ${r.use.replace(/\n/g, '\n  ')}`).join('\n')}`)
  out.push(`**Done:** ${task.done}`, `**Other tasks build:** ${othersLine(doc, task)}`)
  return out.join('\n\n')
}

function renderRound(round: PlanRound) {
  const out = [`**Version ${round.from} → ${round.to}**`]
  if (round.feedback) out.push(`**${round.feedback.name}:** ${round.feedback.text}`)
  else if (round.prompt) out.push(round.prompt)
  if (round.response) out.push(`**Claude:** ${round.response}`)
  out.push(`Changes: ${round.changes.length ? round.changes.join('; ') : 'none'}.`)
  return out.join('\n\n')
}

/** The whole file. */
export function renderPlan(doc: PlanDoc): string {
  const out = [
    `---\nbase: ${doc.base}\n---`,
    `↑ [${doc.title}](${doc.nodeFile})`,
    `# Build plan: ${doc.title} {#${planId(doc.id)}}\n[${doc.title}](${doc.id}): ${doc.goal}`,
    `**Approach:** ${doc.approach}`,
    [
      '| Task | Builds | Files | Rules | Tools |',
      '|---|---|---|---|---|',
      ...doc.tasks.map((t) => `| [${t.n}](#${t.id}) | ${titles(t).replace(/\|/g, '\\|')} | ${code(t.files)} | ${t.rules.join(', ')} | ${t.tools.join(', ')} |`),
    ].join('\n'),
    `**Order**\n${doc.order.map((line) => `- ${line}`).join('\n')}`,
    ...doc.tasks.map((t) => renderTask(doc, t)),
  ]
  if (doc.rounds.length) out.push(`<details><summary>Versions (${versionOf(doc)})</summary>\n\n${doc.rounds.map(renderRound).join('\n\n')}\n\n</details>`)
  return out.join('\n\n') + '\n'
}

// ---- Parsing back ----

const LINK = /\[([^\]]*)\]\(([^)\s]+)\)/g
const codeItems = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)
const names = (text: string) =>
  text
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== 'none')

/** The text after `label` up to the first line that starts one of `stops`, or the end. */
function field(block: string, label: string, stops: string[]): string | null {
  const at = block.indexOf(`**${label}:**`)
  if (at < 0) return null
  const rest = block.slice(at + label.length + 5)
  let end = rest.length
  for (const stop of stops) {
    const found = rest.search(new RegExp(`(^|\\n)\\*\\*${stop}:\\*\\*`))
    if (found >= 0 && found < end) end = found
  }
  return rest.slice(0, end).trim()
}

function parseTask(block: string): PlanTaskEntry | null {
  const head = block.match(/^## Task (\d+): .*? \{#([^}]+)\}/)
  if (!head) return null
  const meta = block.slice(0, block.indexOf('**Goal:**') < 0 ? block.length : block.indexOf('**Goal:**'))
  const line = (label: string) => meta.match(new RegExp(`\\*\\*${label}:\\*\\* ?(.*)`))?.[1] ?? ''
  const rulesLine = line('Rules')
  const reuseText = field(block, 'Reuse', ['Done']) ?? ''
  const reuse: ReuseEntry[] = []
  for (const bullet of reuseText.split(/\n(?=- )/)) {
    const m = bullet.match(/^- `([^`]+)`: ([\s\S]*)$/)
    if (m) reuse.push({ path: m[1]!, use: m[2]!.replace(/\n {2}/g, '\n').trim() })
  }
  return {
    n: Number(head[1]),
    id: head[2]!,
    nodes: [...line('Builds').matchAll(LINK)].map((m) => ({ id: m[2]!, title: m[1]! })),
    files: codeItems(line('Files')),
    rules: names(rulesLine.split('·')[0] ?? ''),
    tools: names(rulesLine.match(/\*\*Tools:\*\* ?(.*)/)?.[1] ?? ''),
    after: [...line('After').matchAll(/task (\d+)/g)].map((m) => Number(m[1])),
    goal: field(block, 'Goal', ['Reuse', 'Done']) ?? '',
    reuse,
    done: field(block, 'Done', ['Other tasks build']) ?? '',
  }
}

function parseRound(text: string): PlanRound | null {
  const head = text.match(/^\*\*Version (\d+) → (\d+)\*\*/)
  if (!head) return null
  let body = text.slice(head[0].length).trim()
  const changesAt = body.search(/(^|\n)Changes: /)
  const changesText = changesAt >= 0 ? body.slice(changesAt).trim().slice('Changes: '.length).replace(/\.$/, '') : ''
  if (changesAt >= 0) body = body.slice(0, changesAt).trim()
  const claudeAt = body.search(/(^|\n)\*\*Claude:\*\* /)
  const response = claudeAt >= 0 ? body.slice(claudeAt).trim().slice('**Claude:** '.length).trim() : undefined
  const opener = (claudeAt >= 0 ? body.slice(0, claudeAt) : body).trim()
  const who = opener.match(/^\*\*([^*\n]+):\*\* /)
  return {
    from: Number(head[1]),
    to: Number(head[2]),
    ...(who ? { feedback: { name: who[1]!, text: opener.slice(who[0].length).trim() } } : opener ? { prompt: opener } : {}),
    ...(response ? { response } : {}),
    changes: changesText && changesText !== 'none' ? changesText.split('; ') : [],
  }
}

/** Reads a plan file back; `null` when it isn't one. */
export function parsePlan(text: string): PlanDoc | null {
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  const base = front?.[1]?.match(/^base:\s*(\S+)/m)?.[1] ?? ''
  let body = (front ? text.slice(front[0].length) : text).replace(/\r\n/g, '\n')
  const title = body.match(/^# Build plan: (.*) \{#([^}]+)\.build\}$/m)
  if (!title) return null
  const nodeFile = body.match(/^↑ \[[^\]]*\]\(([^)]+)\)/m)?.[1] ?? ''
  const goal = body.match(/^# Build plan: .*\n\[[^\]]*\]\([^)]+\): (.*)$/m)?.[1] ?? ''

  let rounds: PlanRound[] = []
  const details = body.indexOf('<details><summary>Versions')
  if (details >= 0) {
    const inner = body.slice(details).replace(/^<details><summary>[^<]*<\/summary>/, '').replace(/<\/details>\s*$/, '').trim()
    rounds = inner
      .split(/\n(?=\*\*Version \d+ → \d+\*\*)/)
      .map((r) => parseRound(r.trim()))
      .filter((r): r is PlanRound => r !== null)
    body = body.slice(0, details)
  }

  const approach = field(body, 'Approach', []) ?? ''
  const approachText = approach.split(/\n\| Task \|/)[0]!.trim()
  const orderAt = body.indexOf('**Order**')
  const firstTask = body.search(/^## Task \d+:/m)
  const order =
    orderAt >= 0
      ? body
          .slice(orderAt + '**Order**'.length, firstTask >= 0 ? firstTask : undefined)
          .split('\n')
          .filter((l) => l.startsWith('- '))
          .map((l) => l.slice(2).trim())
      : []
  const tasks = firstTask >= 0 ? body.slice(firstTask).split(/\n(?=## Task \d+:)/).map((b) => parseTask(b.trim())).filter((t): t is PlanTaskEntry => t !== null) : []
  return { id: title[2]!, base, title: title[1]!, nodeFile, goal, approach: approachText, order, tasks, rounds }
}

// ---- What changed between versions ----


function setChange(label: string, before: string[], after: string[], show: (s: string) => string = (s) => s) {
  const added = after.filter((x) => !before.includes(x))
  const removed = before.filter((x) => !after.includes(x))
  if (!added.length && !removed.length) return null
  return [label, added.length ? `+ ${added.map(show).join(', ')}` : '', removed.length ? `− ${removed.map(show).join(', ')}` : ''].filter(Boolean).join(' ')
}

/**
 * What changed from one version's tasks to the next, field by field, tasks matched by number:
 * tasks added or removed, nodes moved, files, rules, tools or `after` changed; prose fields only
 * named as reworded. Each entry starts `task <n> <field>`, which is how `changedFields` reads it back.
 */
export function planChanges(before: PlanTaskEntry[], after: PlanTaskEntry[]): string[] {
  const out: string[] = []
  const byN = new Map(before.map((t) => [t.n, t]))
  for (const task of after) {
    const old = byN.get(task.n)
    if (!old) {
      out.push(`task ${task.n} added`)
      continue
    }
    const title = (id: string) => task.nodes.find((n) => n.id === id)?.title ?? old.nodes.find((n) => n.id === id)?.title ?? id
    const tick = (s: string) => `\`${s}\``
    const entries = [
      setChange('builds', old.nodes.map((n) => n.id), task.nodes.map((n) => n.id), title),
      setChange('files', old.files, task.files, tick),
      setChange('rules', old.rules, task.rules),
      setChange('tools', old.tools, task.tools),
      setChange('after', old.after.map(String), task.after.map(String), (n) => `task ${n}`),
      old.goal.trim() !== task.goal.trim() ? 'goal reworded' : null,
      setChange('reuse', old.reuse.map((r) => r.path), task.reuse.map((r) => r.path), tick) ??
        (JSON.stringify(old.reuse) !== JSON.stringify(task.reuse) ? 'reuse reworded' : null),
      old.done.trim() !== task.done.trim() ? 'done reworded' : null,
    ]
    for (const entry of entries) if (entry) out.push(`task ${task.n} ${entry}`)
  }
  for (const old of before) if (!after.some((t) => t.n === old.n)) out.push(`task ${old.n} removed`)
  return out
}

/** The fields a round's changes name per task: `added`, or field names. */
export function changedFields(changes: string[]): Map<number, string[]> {
  const map = new Map<number, string[]>()
  for (const change of changes) {
    const m = change.match(/^task (\d+) (added|builds|files|rules|tools|after|goal|reuse|done)\b/)
    if (!m) continue
    const n = Number(m[1])
    map.set(n, [...(map.get(n) ?? []), m[2]!])
  }
  return map
}

// ---- Order ----

/** Why one task waits: for another task (by number), or for a node outside the plan to be built. */
export type Wait = { on: number; why: string } | { outside: string }

/** The Order lines: which tasks start at once, then each waiting task with what it waits for and why. */
export function renderOrder(tasks: { n: number }[], waits: Map<number, Wait[]>): string[] {
  const starters = tasks.filter((t) => !(waits.get(t.n) ?? []).length).map((t) => t.n)
  const out: string[] = []
  if (tasks.length === 1) out.push(starters.length ? `Task ${tasks[0]!.n} starts at once.` : '')
  else if (starters.length > 1) out.push(`Tasks ${list(starters.map(String))} start at once: no dependencies between them and no shared files.`)
  else if (starters.length === 1) out.push(`Task ${starters[0]} starts first.`)
  for (const task of tasks) {
    for (const wait of waits.get(task.n) ?? []) {
      out.push('on' in wait ? `Task ${task.n} waits for task ${wait.on}: ${wait.why}.` : `Task ${task.n} waits for ${wait.outside} to be built, outside this plan.`)
    }
  }
  return out.filter(Boolean)
}

/** What each task waits for, read back from the Order lines for display: "task 1", "Ledger to be built". */
export function waitsFromOrder(order: string[]): Map<number, string[]> {
  const map = new Map<number, string[]>()
  for (const line of order) {
    const m = line.match(/^Task (\d+) waits for (task \d+|.+? to be built)/)
    if (!m) continue
    const n = Number(m[1])
    if (!map.get(n)?.includes(m[2]!)) map.set(n, [...(map.get(n) ?? []), m[2]!])
  }
  return map
}

// ---- Line diffs (Answer changes) ----

/** A plain line diff: unchanged lines with two spaces, removed with `- `, added with `+ `. */
export function lineDiff(before: string, after: string): string {
  const a = before.split('\n')
  const b = after.split('\n')
  const m = a.length
  const n = b.length
  const lcs: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`)
      i++
      j++
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push(`- ${a[i++]}`)
    else out.push(`+ ${b[j++]}`)
  }
  while (i < m) out.push(`- ${a[i++]}`)
  while (j < n) out.push(`+ ${b[j++]}`)
  return out.join('\n')
}
