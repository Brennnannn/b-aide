import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  checkCatalog,
  parseAttachments,
  parsePipe,
  parsePipeline,
  parseRule,
  signOffDefault,
  SIGN_OFF,
  type Attachments,
  type Pipe,
  type Pipeline,
  type PipelineCatalog,
  type Problem,
  type Rule,
} from '../../shared/pipeline'
import { configDir, projectKey } from '../config'
import { gitMaybe, lines, revParse, showFile } from '../git'
import { completeBranch } from '../endeavors/store'

/**
 * Reading a project's pipelines, pipes and rules (planning/pipeline-build.md, Formats this plan
 * fixes). The project's are read from `complete`'s tip, never from an endeavor branch or the
 * folder's files; yours from `~/.b-aide/rules/` and `~/.b-aide/attachments.json`. Nothing is
 * cached: every read is fresh, so a pull or a Save is seen at once.
 */

export const PIPELINES_DIR = 'b-aide/pipelines'
export const PIPES_DIR = 'b-aide/pipes'
export const RULES_DIR = 'b-aide/rules'

export const personalRulesDir = () => path.join(configDir, 'rules')
export const attachmentsFile = () => path.join(configDir, 'attachments.json')

/** Entries of a folder at `rev`: `blob` files and `tree` folders, by name. */
async function entries(dir: string, rev: string, folder: string): Promise<{ name: string; type: 'blob' | 'tree' }[]> {
  return lines(await gitMaybe(dir, ['ls-tree', `${rev}:${folder}`])).flatMap((line) => {
    const match = line.match(/^\d+ (blob|tree) [0-9a-f]+\t(.+)$/)
    return match ? [{ name: match[2]!, type: match[1] as 'blob' | 'tree' }] : []
  })
}

/** The project's pipelines at `rev`. */
async function readPipelines(dir: string, rev: string, problems: Problem[]): Promise<Pipeline[]> {
  const pipelines: Pipeline[] = []
  for (const entry of await entries(dir, rev, PIPELINES_DIR)) {
    if (entry.type !== 'blob' || !entry.name.endsWith('.md')) continue
    const id = entry.name.slice(0, -'.md'.length)
    const parsed = parsePipeline(id, (await showFile(dir, rev, `${PIPELINES_DIR}/${entry.name}`)) ?? '')
    problems.push(...parsed.problems)
    if (parsed.value) pipelines.push(parsed.value)
  }
  return pipelines
}

/** The project's pipes at `rev`, Sign-off's built-in settings when it has no file of its own. */
async function readPipes(dir: string, rev: string, problems: Problem[]): Promise<Pipe[]> {
  const pipes: Pipe[] = []
  for (const entry of await entries(dir, rev, PIPES_DIR)) {
    if (entry.type !== 'tree') continue
    const text = await showFile(dir, rev, `${PIPES_DIR}/${entry.name}/pipe.md`)
    if (text === null) {
      problems.push({ level: 'error', place: { kind: 'pipe', id: entry.name }, message: `b-aide/pipes/${entry.name}/ has no pipe.md.` })
      continue
    }
    const parsed = parsePipe(entry.name, text)
    problems.push(...parsed.problems)
    if (parsed.value) pipes.push(parsed.value)
  }
  if (!pipes.some((p) => p.id === SIGN_OFF)) pipes.push(signOffDefault())
  return pipes
}

/** The project's rules at `rev`: one folder per rule, flat. */
async function readProjectRules(dir: string, rev: string, problems: Problem[]): Promise<Rule[]> {
  const rules: Rule[] = []
  for (const entry of await entries(dir, rev, RULES_DIR)) {
    if (entry.type !== 'tree') continue
    const text = await showFile(dir, rev, `${RULES_DIR}/${entry.name}/SKILL.md`)
    if (text === null) {
      problems.push({ level: 'error', place: { kind: 'rule', name: entry.name, source: 'project' }, message: `b-aide/rules/${entry.name}/ has no SKILL.md.` })
      continue
    }
    const parsed = parseRule(entry.name, 'project', text)
    problems.push(...parsed.problems)
    if (parsed.value) rules.push(parsed.value)
  }
  return rules
}

/** Your personal rules, `~/.b-aide/rules/<name>/SKILL.md`. */
export function readPersonalRules(problems: Problem[]): Rule[] {
  const base = personalRulesDir()
  if (!existsSync(base)) return []
  const rules: Rule[] = []
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const file = path.join(base, entry.name, 'SKILL.md')
    if (!existsSync(file)) continue
    const parsed = parseRule(entry.name, 'personal', readFileSync(file, 'utf8'))
    problems.push(...parsed.problems)
    if (parsed.value) rules.push(parsed.value)
  }
  return rules
}

/** Your attachments for this project: `~/.b-aide/attachments.json`, keyed by the project key. */
export function readAttachments(dir: string, problems: Problem[]): Attachments {
  const file = attachmentsFile()
  if (!existsSync(file)) return {}
  let all: unknown
  try {
    all = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    problems.push({ level: 'error', place: { kind: 'attachments' }, message: `attachments.json can't be read: ${error instanceof Error ? error.message : String(error)}.` })
    return {}
  }
  if (!all || typeof all !== 'object' || Array.isArray(all)) {
    problems.push({ level: 'error', place: { kind: 'attachments' }, message: 'attachments.json must be `{ "<project key>": { "<pipe id>": ["<rule>"] } }`.' })
    return {}
  }
  const parsed = parseAttachments((all as Record<string, unknown>)[projectKey(dir)])
  problems.push(...parsed.problems)
  return parsed.value ?? {}
}

/** Everything about the project's pipelines, pipes and rules, read from `complete`'s tip, with every check run. */
export async function readCatalog(dir: string): Promise<PipelineCatalog> {
  const branch = await completeBranch(dir)
  const commit = await revParse(dir, branch)
  const problems: Problem[] = []
  const [pipelines, pipes, projectRules] = commit
    ? await Promise.all([readPipelines(dir, commit, problems), readPipes(dir, commit, problems), readProjectRules(dir, commit, problems)])
    : [[], [signOffDefault()], []]
  const rules = [...projectRules, ...readPersonalRules(problems)]
  const attachments = readAttachments(dir, problems)
  const catalog = { commit, completeBranch: branch, pipelines, pipes, rules, attachments }
  return { ...catalog, problems: checkCatalog(catalog, problems) }
}

/**
 * What a run of an agent pipe uses from its file, until chunk 3's runner reads pipes itself: the
 * model, effort and turn limit of `pipeId` on `complete`'s tip, or `fallback` when the project
 * has no such agent pipe.
 */
export async function pipeRunSettings(dir: string, pipeId: string, fallback: { model: string; effort: string; maxTurns: { base: number; perNode: number; cap: number } }) {
  const catalog = await readCatalog(dir)
  const pipe = catalog.pipes.find((p) => p.id === pipeId)
  if (pipe?.kind === 'agent' || pipe?.kind === 'sign-off') return { model: pipe.model, effort: pipe.effort, maxTurns: pipe.maxTurns, catalog }
  return { ...fallback, catalog }
}
