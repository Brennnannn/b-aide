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
import { configDir, projectKey, writeJsonAtomic } from '../config'
import { gitMaybe, lines, revParse, showFile } from '../git'
import { completeBranch } from '../endeavors/store'
import { commitLibraryChanges, homePrefix, isLibrary, ready as libraryReady, withLibraryLock } from '../library/repo'

/**
 * Reading a project's pipelines, pipes and rules (planning/pipeline-build.md, Formats this plan
 * fixes). The project's are read from `complete`'s tip, never from an endeavor branch or the
 * folder's files; yours from `~/.b-aide/rules/` and `~/.b-aide/attachments.json`. Your library
 * (chunk 12) is read the same way, from its `main`, as if it were a project. Nothing is
 * cached: every read is fresh, so a pull or a Save is seen at once.
 */

export const PIPELINES_DIR = 'b-aide/pipelines'
export const PIPES_DIR = 'b-aide/pipes'
export const RULES_DIR = 'b-aide/rules'

/** The folders in a project (`b-aide/…`) or in your library (no prefix, chunk 12). */
export const pipelinesDir = (dir: string) => `${homePrefix(dir)}pipelines`
export const pipesDir = (dir: string) => `${homePrefix(dir)}pipes`
export const rulesDir = (dir: string) => `${homePrefix(dir)}rules`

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
  for (const entry of await entries(dir, rev, pipelinesDir(dir))) {
    if (entry.type !== 'blob' || !entry.name.endsWith('.md')) continue
    const id = entry.name.slice(0, -'.md'.length)
    const parsed = parsePipeline(id, (await showFile(dir, rev, `${pipelinesDir(dir)}/${entry.name}`)) ?? '')
    problems.push(...parsed.problems)
    if (parsed.value) pipelines.push(parsed.value)
  }
  return pipelines
}

/** The project's pipes at `rev`, Sign-off's built-in settings when it has no file of its own. */
async function readPipes(dir: string, rev: string, problems: Problem[]): Promise<Pipe[]> {
  const pipes: Pipe[] = []
  for (const entry of await entries(dir, rev, pipesDir(dir))) {
    if (entry.type !== 'tree') continue
    const text = await showFile(dir, rev, `${pipesDir(dir)}/${entry.name}/pipe.md`)
    if (text === null) {
      problems.push({ level: 'error', place: { kind: 'pipe', id: entry.name }, message: `${pipesDir(dir)}/${entry.name}/ has no pipe.md.` })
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
  for (const entry of await entries(dir, rev, rulesDir(dir))) {
    if (entry.type !== 'tree') continue
    const text = await showFile(dir, rev, `${rulesDir(dir)}/${entry.name}/SKILL.md`)
    if (text === null) {
      problems.push({ level: 'error', place: { kind: 'rule', name: entry.name, source: 'project' }, message: `${rulesDir(dir)}/${entry.name}/ has no SKILL.md.` })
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

const firstCommits = new Map<string, string>()

/**
 * The key your attachments are kept under for a project (decided 2026-12-13): its repo's first
 * commit, the same in every clone on every machine, unlike its folder. `projectKey` (the folder)
 * when the repo has no commits yet.
 */
export async function attachmentKey(dir: string): Promise<string> {
  const known = firstCommits.get(dir)
  if (known) return known
  const branch = await completeBranch(dir).catch(() => 'HEAD')
  const roots = lines(await gitMaybe(dir, ['rev-list', '--max-parents=0', branch]))
  const key = roots.length ? [...roots].sort()[0]! : projectKey(dir)
  if (roots.length) firstCommits.set(dir, key)
  return key
}

/** `~/.b-aide/attachments.json` whole, `{}` when it's missing or can't be read. */
export function readAttachmentsFile(): Record<string, Record<string, string[]>> {
  try {
    const all = JSON.parse(readFileSync(attachmentsFile(), 'utf8')) as unknown
    return all && typeof all === 'object' && !Array.isArray(all) ? (all as Record<string, Record<string, string[]>>) : {}
  } catch {
    return {}
  }
}

/** Moves a project's entry from its old key (the folder's) to its first commit, once. */
async function moveOldKey(dir: string, key: string) {
  const old = projectKey(dir)
  if (old === key || !existsSync(attachmentsFile()) || !readAttachmentsFile()[old]) return
  await libraryReady()
  // Read again inside the lock: another request may have moved it meanwhile
  const moved = await withLibraryLock(async () => {
    const all = readAttachmentsFile()
    if (!all[old]) return false
    all[key] = { ...all[old], ...(all[key] ?? {}) }
    delete all[old]
    writeJsonAtomic(attachmentsFile(), all)
    return true
  })
  if (moved) await commitLibraryChanges(`Attachments: key ${path.basename(dir)} by its first commit`)
}

/** Your attachments for this project: `~/.b-aide/attachments.json`, keyed by the repo's first commit. Your library has none. */
export async function readAttachments(dir: string, problems: Problem[]): Promise<Attachments> {
  if (isLibrary(dir)) return {}
  const key = await attachmentKey(dir)
  await moveOldKey(dir, key)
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
  const parsed = parseAttachments((all as Record<string, unknown>)[key])
  problems.push(...parsed.problems)
  return parsed.value ?? {}
}

/** Everything about the project's pipelines, pipes and rules, read from `complete`'s tip, with every check run. */
export async function readCatalog(dir: string): Promise<PipelineCatalog> {
  if (isLibrary(dir)) await libraryReady()
  const branch = await completeBranch(dir)
  const commit = await revParse(dir, branch)
  const problems: Problem[] = []
  const [pipelines, pipes, projectRules] = commit
    ? await Promise.all([readPipelines(dir, commit, problems), readPipes(dir, commit, problems), readProjectRules(dir, commit, problems)])
    : [[], [signOffDefault()], []]
  // In your library its own rules are your rules: there's no second layer to attach
  const rules = isLibrary(dir) ? projectRules : [...projectRules, ...readPersonalRules(problems)]
  const attachments = await readAttachments(dir, problems)
  const catalog = { commit, completeBranch: branch, pipelines, pipes, rules, attachments }
  return { ...catalog, problems: checkCatalog(catalog, problems) }
}
