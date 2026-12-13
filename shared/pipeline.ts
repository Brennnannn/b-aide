/**
 * Pipelines, pipes and rules (planning/conceptual/pipeline.md; formats in planning/pipeline-build.md,
 * Formats this plan fixes): their types, parsing each file's text, and the Save checks as pure
 * functions. Shared by the local API and the UI. No Node or DOM imports.
 */

import { FrontmatterError, parseFrontmatter, type YamlMap, type YamlValue } from './frontmatter'
import { DEFAULT_MODEL, PROVIDER_EFFORTS, modelRefProblem, type ProviderId } from './settings'

// ---- Types ----

/** What a pipe takes in (pipeline.md, So: three settings). Sub-tree and root are consolidations. */
export type AppliesTo = 'node' | 'artifact' | 'sub-tree' | 'root'
export type Starts = 'manually' | 'automatically'
export type Approves = 'you' | 'automatically'

export const APPLIES_TO: AppliesTo[] = ['node', 'artifact', 'sub-tree', 'root']
const STARTS: Starts[] = ['manually', 'automatically']
const APPROVES: Approves[] = ['you', 'automatically']

/** Sign-off's ID. It's built in: always root, starts automatically, approved by you. */
export const SIGN_OFF = 'sign-off'

/** One pipe in a pipeline, with its three settings. Sign-off's are fixed. */
export type PipelineStep = { pipe: string; appliesTo: AppliesTo; starts: Starts; approves: Approves }

/** `b-aide/pipelines/<id>.md`. */
/** `copiedFrom`, when set, names the pipeline in your library this one was copied from (chunk 12). */
export type Pipeline = { id: string; name: string; default: boolean; pipes: PipelineStep[]; copiedFrom?: CopiedFrom | null }

export type TurnLimit = { base: number; perNode: number; cap: number }
export type CopiedFrom = { library: string; version: string }

/** The built-in tools an agent pipe can switch on. */
export const BUILT_IN_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'WebFetch', 'WebSearch'] as const

/** An agent pipe's defaults (pipeline.md, An agent pipe adds). */
export const PIPE_DEFAULTS = {
  tools: ['Read', 'Grep', 'Glob'],
  model: DEFAULT_MODEL,
  effort: 'medium',
  maxTurns: { base: 40, perNode: 20, cap: 150 } satisfies TurnLimit,
}

/** `color` is any CSS colour (decided 2026-12-09); `null` when the pipe has none. Its icon is `icon.svg` beside `pipe.md`. */
type PipeBase = { id: string; name: string; rules: string[]; copiedFrom: CopiedFrom | null; color: string | null }
export type AgentPipe = PipeBase & { kind: 'agent'; tools: string[]; model: string; effort: string; maxTurns: TurnLimit; prompt: string }
export type MechanicalPipe = PipeBase & { kind: 'mechanical' }
/** `b-aide/pipes/sign-off/pipe.md`: rules and model settings only; its prompt is B-aide's. */
export type SignOffPipe = PipeBase & { kind: 'sign-off'; model: string; effort: string; maxTurns: TurnLimit }
/** `b-aide/pipes/<id>/pipe.md`; the ID is the folder name. */
export type Pipe = AgentPipe | MechanicalPipe | SignOffPipe

/** Sign-off as it runs when the project has no `sign-off/pipe.md`. */
export const signOffDefault = (): SignOffPipe => ({
  id: SIGN_OFF,
  name: 'Sign-off',
  kind: 'sign-off',
  rules: [],
  copiedFrom: null,
  color: null,
  model: PIPE_DEFAULTS.model,
  effort: PIPE_DEFAULTS.effort,
  maxTurns: { ...PIPE_DEFAULTS.maxTurns },
})

export type RuleSource = 'project' | 'personal'
export type RuleStep = { run: string } | { confirm: string }
type RuleBase = { name: string; source: RuleSource; description: string }
/** A body the pipe's agent reads (pipeline.md, How rules apply). `tools:` as in rules.md. */
export type AgenticRule = RuleBase & { kind: 'agentic'; body: string; tools: string[] }
/** Steps code runs at the pipe's exit; `paths:` says when it's worth running. */
export type MechanicalRule = RuleBase & { kind: 'mechanical'; steps: RuleStep[]; paths: string[] }
/** `b-aide/rules/<name>/SKILL.md`, or `~/.b-aide/rules/<name>/SKILL.md`. The kind is the file's shape. */
export type Rule = AgenticRule | MechanicalRule

/** Your attachments of personal rules: `~/.b-aide/attachments.json`, for one project, by pipe ID. */
export type Attachments = Record<string, string[]>

/** Where a problem is. */
export type ProblemPlace =
  | { kind: 'pipeline'; id: string }
  | { kind: 'pipe'; id: string }
  | { kind: 'rule'; name: string; source: RuleSource }
  | { kind: 'attachments' }
  | { kind: 'project' }

/** An error refuses Save; a warning doesn't (pipeline.md, The Pipeline tab). */
export type Problem = { level: 'error' | 'warning'; place: ProblemPlace; message: string }

/** What parsing one file gives: the value, or `null` when it can't be read at all, and what's wrong. */
export type Parsed<T> = { value: T | null; problems: Problem[] }

// ---- Shared helpers ----

/** IDs and rule names: a lowercase slug, as folder and file names. */
export const SLUG = /^[a-z0-9][a-z0-9-]*$/

/** Options as `a`, `b` or `c`, for messages. */
const orList = (options: string[]) => options.map((o) => `\`${o}\``).join(', ').replace(/, ([^,]*)$/, ' or $1')

const isMap = (v: YamlValue | undefined): v is YamlMap => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/** Reads the frontmatter, turning a syntax error into a problem. */
function frontmatter(text: string, place: ProblemPlace, file: string): { data: YamlMap; body: string; hasFrontmatter: boolean } | Problem {
  try {
    return parseFrontmatter(text)
  } catch (error) {
    const message = error instanceof FrontmatterError ? error.message : String(error)
    return { level: 'error', place, message: `${file} can't be read: ${message}.` }
  }
}

/** Field readers that note what's wrong and fall back, so one bad field doesn't hide the rest. */
function fields(data: YamlMap, place: ProblemPlace, problems: Problem[]) {
  const error = (message: string) => problems.push({ level: 'error', place, message })
  return {
    error,
    string(key: string, fallback: string): string {
      const v = data[key]
      if (v === undefined || v === null) return fallback
      if (typeof v === 'string' || typeof v === 'number') return String(v)
      error(`\`${key}\` must be text.`)
      return fallback
    },
    strings(key: string, fallback: string[]): string[] {
      const v = data[key]
      if (v === undefined || v === null) return fallback
      if (Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number')) return v.map(String)
      error(`\`${key}\` must be a list of names, like \`[a, b]\`.`)
      return fallback
    },
    turns(key: string): TurnLimit {
      const v = data[key]
      const fallback = { ...PIPE_DEFAULTS.maxTurns }
      if (v === undefined || v === null) return fallback
      if (!isMap(v)) {
        error(`\`${key}\` must be \`{ base, perNode, cap }\`.`)
        return fallback
      }
      const out = { ...fallback }
      for (const part of ['base', 'perNode', 'cap'] as const) {
        const n = v[part]
        if (n === undefined) continue
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) error(`\`${key}.${part}\` must be a whole number.`)
        else out[part] = n
      }
      for (const extra of Object.keys(v)) if (!['base', 'perNode', 'cap'].includes(extra)) error(`\`${key}\` has no \`${extra}\`; it takes base, perNode and cap.`)
      if (out.cap < 1) error(`\`${key}.cap\` must be at least 1.`)
      if (out.base > out.cap) error(`\`${key}.base\` (${out.base}) is over its cap (${out.cap}).`)
      return out
    },
    copiedFrom(): CopiedFrom | null {
      const v = data.copiedFrom
      if (v === undefined || v === null) return null
      if (!isMap(v) || v.library === undefined || v.version === undefined) {
        error('`copiedFrom` must be `{ library, version }`.')
        return null
      }
      return { library: String(v.library), version: String(v.version) }
    },
    unknown(allowed: string[], what: string) {
      for (const key of Object.keys(data)) if (!allowed.includes(key)) error(`${what} has no \`${key}\` field; it takes ${allowed.map((k) => `\`${k}\``).join(', ')}.`)
    },
  }
}

// ---- Parsing ----

/** Parses `b-aide/pipelines/<id>.md`. */
export function parsePipeline(id: string, text: string): Parsed<Pipeline> {
  const place: ProblemPlace = { kind: 'pipeline', id }
  const problems: Problem[] = []
  if (!SLUG.test(id)) problems.push({ level: 'error', place, message: `\`${id}\` isn't a valid pipeline ID: use lowercase letters, digits and dashes.` })
  const read = frontmatter(text, place, `pipelines/${id}.md`)
  if ('level' in read) return { value: null, problems: [...problems, read] }
  const f = fields(read.data, place, problems)
  f.unknown(['name', 'default', 'pipes', 'copiedFrom'], 'A pipeline')
  const name = f.string('name', id)
  const isDefault = read.data.default ?? false
  if (typeof isDefault !== 'boolean') f.error('`default` must be `true` or `false`.')
  const rawPipes = read.data.pipes
  const pipes: PipelineStep[] = []
  if (!Array.isArray(rawPipes)) f.error('`pipes` must be a list of `{ pipe, appliesTo, starts, approves }`.')
  else
    rawPipes.forEach((raw, i) => {
      const where = `Pipe ${i + 1}`
      if (!isMap(raw) || typeof raw.pipe !== 'string') {
        f.error(`${where} must be \`{ pipe: <id>, appliesTo, starts, approves }\`.`)
        return
      }
      const pipe = raw.pipe
      if (pipe === SIGN_OFF) {
        const extra = Object.keys(raw).filter((k) => k !== 'pipe')
        if (extra.length) f.error(`Sign-off takes no settings (it's always root, starts automatically, approved by you): remove ${extra.map((k) => `\`${k}\``).join(', ')}.`)
        pipes.push({ pipe, appliesTo: 'root', starts: 'automatically', approves: 'you' })
        return
      }
      const pick = <T extends string>(key: string, options: T[]): T => {
        const v = raw[key]
        if (typeof v === 'string' && (options as string[]).includes(v)) return v as T
        f.error(`${where} (\`${pipe}\`): \`${key}\` must be ${orList(options)}${v === undefined ? '' : `, not \`${String(v)}\``}.`)
        return options[0]!
      }
      for (const key of Object.keys(raw)) if (!['pipe', 'appliesTo', 'starts', 'approves'].includes(key)) f.error(`${where} (\`${pipe}\`) has no \`${key}\` setting.`)
      pipes.push({ pipe, appliesTo: pick('appliesTo', APPLIES_TO), starts: pick('starts', STARTS), approves: pick('approves', APPROVES) })
    })
  return { value: { id, name, default: isDefault === true, pipes, copiedFrom: f.copiedFrom() }, problems }
}

/** Parses `b-aide/pipes/<id>/pipe.md`. */
export function parsePipe(id: string, text: string): Parsed<Pipe> {
  const place: ProblemPlace = { kind: 'pipe', id }
  const problems: Problem[] = []
  if (!SLUG.test(id)) problems.push({ level: 'error', place, message: `\`${id}\` isn't a valid pipe ID: use lowercase letters, digits and dashes.` })
  const read = frontmatter(text, place, `pipes/${id}/pipe.md`)
  if ('level' in read) return { value: null, problems: [...problems, read] }
  const f = fields(read.data, place, problems)
  const color = f.string('color', '').trim()
  const base = { id, rules: f.strings('rules', []), copiedFrom: f.copiedFrom(), color: color || null }

  if (id === SIGN_OFF) {
    f.unknown(['name', 'kind', 'rules', 'model', 'effort', 'maxTurns', 'copiedFrom', 'color'], "Sign-off's pipe.md")
    if (read.data.kind !== undefined) f.error("Sign-off's kind is built in: remove `kind`.")
    if (read.body.trim()) problems.push({ level: 'warning', place, message: "Sign-off's prompt is B-aide's: the text under its frontmatter is ignored." })
    return {
      value: { ...base, name: f.string('name', 'Sign-off'), kind: 'sign-off', model: f.string('model', PIPE_DEFAULTS.model), effort: f.string('effort', PIPE_DEFAULTS.effort), maxTurns: f.turns('maxTurns') },
      problems,
    }
  }

  const name = f.string('name', '')
  if (!name.trim()) f.error('A pipe needs a `name`.')
  const kind = read.data.kind
  if (kind === 'mechanical') {
    f.unknown(['name', 'kind', 'rules', 'copiedFrom', 'color'], 'A mechanical pipe')
    if (read.body.trim()) problems.push({ level: 'warning', place, message: 'A mechanical pipe has no prompt: the text under its frontmatter is ignored.' })
    return { value: { ...base, name, kind: 'mechanical' }, problems }
  }
  if (kind !== 'agent') f.error(`\`kind\` must be \`agent\` or \`mechanical\`${kind === undefined ? '' : `, not \`${String(kind)}\``}.`)
  f.unknown(['name', 'kind', 'tools', 'model', 'effort', 'maxTurns', 'rules', 'copiedFrom', 'color'], 'An agent pipe')
  return {
    value: {
      ...base,
      name,
      kind: 'agent',
      tools: f.strings('tools', PIPE_DEFAULTS.tools),
      model: f.string('model', PIPE_DEFAULTS.model),
      effort: f.string('effort', PIPE_DEFAULTS.effort),
      maxTurns: f.turns('maxTurns'),
      prompt: read.body.trim(),
    },
    problems,
  }
}

/** Parses a rule's `SKILL.md`. Its kind is its shape: `steps:` makes it mechanical, a body agentic. */
export function parseRule(name: string, source: RuleSource, text: string): Parsed<Rule> {
  const place: ProblemPlace = { kind: 'rule', name, source }
  const problems: Problem[] = []
  if (!SLUG.test(name)) problems.push({ level: 'error', place, message: `\`${name}\` isn't a valid rule name: use lowercase letters, digits and dashes.` })
  const read = frontmatter(text, place, `rules/${name}/SKILL.md`)
  if ('level' in read) return { value: null, problems: [...problems, read] }
  const f = fields(read.data, place, problems)
  const description = f.string('description', '')
  const declared = f.string('name', name)
  if (declared !== name) problems.push({ level: 'warning', place, message: `Its frontmatter says \`name: ${declared}\`, but its folder is \`${name}\`; the folder name is the one pipes attach.` })

  if (read.data.steps !== undefined) {
    // Skill fields Claude Code reads are allowed too, so a rule stays a working skill
    f.unknown(['name', 'description', 'steps', 'paths', 'allowed-tools'], 'A mechanical rule')
    const steps: RuleStep[] = []
    const raw = read.data.steps
    if (!Array.isArray(raw)) f.error('`steps` must be a list of `run:` and `confirm:` steps.')
    else
      raw.forEach((step, i) => {
        const keys = isMap(step) ? Object.keys(step) : []
        if (!isMap(step) || keys.length !== 1 || !(keys[0] === 'run' || keys[0] === 'confirm') || typeof step[keys[0]] !== 'string' || !String(step[keys[0]]).trim()) {
          f.error(`Step ${i + 1} must be \`- run: <command>\` or \`- confirm: <what to do>\`.`)
          return
        }
        steps.push(keys[0] === 'run' ? { run: String(step.run) } : { confirm: String(step.confirm) })
      })
    if (Array.isArray(raw) && raw.length === 0) problems.push({ level: 'warning', place, message: 'It has no steps, so it does nothing.' })
    return { value: { name, source, description, kind: 'mechanical', steps, paths: f.strings('paths', []) }, problems }
  }

  f.unknown(['name', 'description', 'tools', 'allowed-tools', 'paths'], 'An agentic rule')
  if (read.data.paths !== undefined) f.error('`paths:` is only for mechanical rules: an agentic rule is always injected whole.')
  const body = read.body.trim()
  if (!body) f.error('An agentic rule needs a body (the text the agent reads), or `steps:` to make it mechanical.')
  return { value: { name, source, description, kind: 'agentic', body, tools: f.strings('tools', []) }, problems }
}

/** Parses `~/.b-aide/attachments.json`'s entry for one project. */
export function parseAttachments(value: unknown): Parsed<Attachments> {
  const place: ProblemPlace = { kind: 'attachments' }
  if (value === undefined || value === null) return { value: {}, problems: [] }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { value: {}, problems: [{ level: 'error', place, message: 'This project\'s entry in attachments.json must be `{ "<pipe id>": ["<rule>"] }`.' }] }
  const out: Attachments = {}
  const problems: Problem[] = []
  for (const [pipe, rules] of Object.entries(value)) {
    if (Array.isArray(rules) && rules.every((r) => typeof r === 'string')) out[pipe] = rules
    else problems.push({ level: 'error', place, message: `attachments.json: \`${pipe}\` must be a list of rule names.` })
  }
  return { value: out, problems }
}

// ---- Save checks ----

/**
 * Which pipe can feed which (pipeline.md, Which pipe can feed which): node pipes feed anything,
 * nothing narrower follows a consolidation, a sub-tree never follows a sub-tree, and after a root
 * only artifact pipes.
 */
export const FEEDS: Record<AppliesTo, AppliesTo[]> = {
  node: ['node', 'artifact', 'sub-tree', 'root'],
  artifact: ['artifact', 'sub-tree', 'root'],
  'sub-tree': ['artifact', 'root'],
  root: ['artifact'],
}

/** The checks on a pipeline's order: one Sign-off, each pipe once, it exists, and each pair of neighbours fits. */
export function checkPipeline(pipeline: Pipeline, pipes: ReadonlyMap<string, Pipe>): Problem[] {
  const place: ProblemPlace = { kind: 'pipeline', id: pipeline.id }
  const problems: Problem[] = []
  const error = (message: string) => problems.push({ level: 'error', place, message })
  const steps = pipeline.pipes

  const signOffs = steps.filter((s) => s.pipe === SIGN_OFF).length
  if (signOffs === 0) error('It has no Sign-off: every pipeline has exactly one.')
  if (signOffs > 1) error(`Sign-off appears ${signOffs} times: every pipeline has exactly one.`)

  const seen = new Set<string>()
  for (const step of steps) {
    if (seen.has(step.pipe) && step.pipe !== SIGN_OFF) error(`\`${step.pipe}\` appears more than once: a pipe can be in a pipeline only once, since approvals name pipes by ID.`)
    seen.add(step.pipe)
    if (step.pipe !== SIGN_OFF && !pipes.has(step.pipe)) error(`There's no pipe \`${step.pipe}\` (no b-aide/pipes/${step.pipe}/pipe.md).`)
  }

  if (steps.length && steps[0]!.appliesTo !== 'node') error(`The first pipe, \`${steps[0]!.pipe}\`, must apply to a node: only a node pipe can design a tree node.`)
  for (let i = 1; i < steps.length; i++) {
    const from = steps[i - 1]!
    const to = steps[i]!
    if (!FEEDS[from.appliesTo].includes(to.appliesTo)) {
      error(`A ${from.appliesTo} pipe (\`${from.pipe}\`) can't feed a ${to.appliesTo} pipe (\`${to.pipe}\`): a ${from.appliesTo} pipe feeds ${FEEDS[from.appliesTo].join(', ')}.`)
    }
  }

  // Warnings don't refuse Save
  const first = steps[0]
  if (first && first.appliesTo === 'node' && first.starts === 'automatically') {
    problems.push({ level: 'warning', place, message: `The first pipe, \`${first.pipe}\`, starts automatically: it will run on every new node with nothing from you.` })
  }
  return problems
}

/** The checks on one pipe's insides: an agent pipe has a base prompt, its tools and model exist; its rules exist. */
export function checkPipe(pipe: Pipe, projectRules: ReadonlyMap<string, Rule>): Problem[] {
  const place: ProblemPlace = { kind: 'pipe', id: pipe.id }
  const problems: Problem[] = []
  const error = (message: string) => problems.push({ level: 'error', place, message })

  if (pipe.kind === 'agent') {
    if (!pipe.prompt) error('An agent pipe needs a base prompt: the text under its frontmatter.')
    const unknown = pipe.tools.filter((t) => !(BUILT_IN_TOOLS as readonly string[]).includes(t))
    if (unknown.length) error(`No built-in tool ${unknown.map((t) => `\`${t}\``).join(', ')}: choose from ${BUILT_IN_TOOLS.join(', ')}. MCP servers come from rules' \`tools:\`.`)
  }
  if (pipe.kind === 'agent' || pipe.kind === 'sign-off') {
    const modelProblem = modelRefProblem(pipe.model)
    if (modelProblem) error(modelProblem)
    else {
      const provider = pipe.model.split('.')[0] as ProviderId
      const efforts = PROVIDER_EFFORTS[provider]
      if (!efforts.some((e) => e.id === pipe.effort)) error(`\`effort: ${pipe.effort}\` isn't one ${provider} takes: use ${efforts.map((e) => e.id).join(', ')}.`)
    }
  }

  const seen = new Set<string>()
  for (const rule of pipe.rules) {
    if (seen.has(rule)) problems.push({ level: 'warning', place, message: `\`${rule}\` is attached twice.` })
    seen.add(rule)
    if (!projectRules.has(rule)) error(`There's no project rule \`${rule}\` (no b-aide/rules/${rule}/SKILL.md).`)
  }
  return problems
}

/** Project-wide checks: exactly one default pipeline. */
export function checkProject(pipelines: Pipeline[]): Problem[] {
  if (!pipelines.length) return []
  const defaults = pipelines.filter((p) => p.default)
  const place: ProblemPlace = { kind: 'project' }
  if (defaults.length === 1) return []
  if (!defaults.length) return [{ level: 'error', place, message: 'No pipeline has `default: true`: exactly one must.' }]
  return [{ level: 'error', place, message: `${defaults.map((p) => `\`${p.id}\``).join(', ')} all say \`default: true\`: exactly one may.` }]
}

/** Your attachments: each names a personal rule you have. A pipe the project lacks is fine (unattached there). */
export function checkAttachments(attachments: Attachments, personalRules: ReadonlyMap<string, Rule>, projectRules: ReadonlyMap<string, Rule>): Problem[] {
  const problems: Problem[] = []
  const place: ProblemPlace = { kind: 'attachments' }
  for (const [pipe, names] of Object.entries(attachments)) {
    for (const name of names) {
      if (personalRules.has(name)) continue
      problems.push({
        level: 'error',
        place,
        message: projectRules.has(name)
          ? `\`${name}\` on \`${pipe}\` is a project rule: attach it in the pipe's own \`rules:\`, not in your attachments.`
          : `You attached \`${name}\` to \`${pipe}\`, but there's no ~/.b-aide/rules/${name}/SKILL.md.`,
      })
    }
  }
  for (const name of personalRules.keys()) {
    if (projectRules.has(name)) problems.push({ level: 'warning', place: { kind: 'rule', name, source: 'personal' }, message: `The project has a rule named \`${name}\` too; names are unique across a project, so rename yours.` })
  }
  return problems
}

/** Everything about a project's pipelines, pipes and rules, as the API serves it. */
export type PipelineCatalog = {
  /** The commit everything was read from: `complete`'s tip. */
  commit: string | null
  completeBranch: string
  pipelines: Pipeline[]
  pipes: Pipe[]
  rules: Rule[]
  attachments: Attachments
  /** Parse problems and Save checks together. */
  problems: Problem[]
}

/** Runs every check over what was read, after parse problems. */
export function checkCatalog(catalog: Omit<PipelineCatalog, 'problems'>, parseProblems: Problem[]): Problem[] {
  const pipes = new Map(catalog.pipes.map((p) => [p.id, p]))
  const projectRules = new Map(catalog.rules.filter((r) => r.source === 'project').map((r) => [r.name, r]))
  const personalRules = new Map(catalog.rules.filter((r) => r.source === 'personal').map((r) => [r.name, r]))
  return [
    ...parseProblems,
    ...checkProject(catalog.pipelines),
    ...catalog.pipelines.flatMap((p) => checkPipeline(p, pipes)),
    ...catalog.pipes.flatMap((p) => checkPipe(p, projectRules)),
    ...checkAttachments(catalog.attachments, personalRules, projectRules),
  ]
}

/** The agentic rules a pipe's agent reads, in name order: the project's it lists, then yours attached to it. */
export function agenticRulesFor(pipeId: string, catalog: Pick<PipelineCatalog, 'pipes' | 'rules' | 'attachments'>): AgenticRule[] {
  const pipe = catalog.pipes.find((p) => p.id === pipeId)
  const wanted = [...(pipe?.rules ?? []).map((name) => ['project', name] as const), ...(catalog.attachments[pipeId] ?? []).map((name) => ['personal', name] as const)]
  const rules = wanted
    .map(([source, name]) => catalog.rules.find((r) => r.source === source && r.name === name))
    .filter((r): r is AgenticRule => r?.kind === 'agentic')
  return rules.sort((a, b) => a.name.localeCompare(b.name))
}
