import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { RuleSummary } from '../../shared/api-types'
import { parseRule, type Rule } from '../../shared/pipeline'
import { draftOf, emptyDraft, parseDraft, skillText, type RuleDraft, type RuleFile } from '../../shared/rule-draft'
import { configDir, isDirectory, readSettings } from '../config'
import { git, gitMaybe, lines, revParse, showFile } from '../git'
import { completeBranch } from '../endeavors/store'
import { attachmentKey, readAttachmentsFile, readCatalog, personalRulesDir, RULES_DIR } from '../pipeline/catalog'
import { libraryDir } from '../library/repo'
import { readState, updateState, type RuleChangeRecord } from '../state'
import { worktreePath } from '../worktree'
import { projectKey } from '../config'

/**
 * Where rules are and where a change to one is drafted (planning/pipeline-build.md, chunk 9,
 * decided 2026-12-10). A project's rules are read from `complete`'s tip; a change to one is drafted
 * in a worktree detached there, the draft being the files under `b-aide/rules/<name>/`. Your own
 * rules (`user`) are files in `~/.b-aide/rules/`, drafted in a plain folder until chunk 12 makes
 * that a repo.
 */

export const USER = 'user'
export const isUser = (scope: string) => scope === USER

/** The folder whose `state.json` holds a scope's changes and legislator sessions: the project, or one for your own rules. */
export function stateDir(scope: string) {
  if (!isUser(scope)) return scope
  const dir = path.join(configDir, 'user-rules')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** The project folders known to B-aide (Settings' list), for your rules' attachments. */
export const knownProjectDirs = () => readSettings().projects.map((p) => p.path).filter((p) => p && isDirectory(p))

/** The rule's folder inside a change's working folder. */
export const ruleFolder = (scope: string, worktree: string, name: string) => (isUser(scope) ? path.join(worktree, name) : path.join(worktree, RULES_DIR, name))

/** Every file under a folder, relative, with `/`. */
function walk(folder: string, prefix = ''): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    return entry.isDirectory() ? walk(path.join(folder, entry.name), rel) : [rel]
  })
}

/** A rule's files as a draft reads them: `SKILL.md` apart, the rest as files. */
function draftFromFiles(name: string, skill: string | null, files: RuleFile[]): { draft: RuleDraft | null; problems: { level: 'error' | 'warning'; message: string }[] } {
  if (skill === null) return { draft: null, problems: [{ level: 'error', message: `${name} has no SKILL.md.` }] }
  const { draft, problems } = parseDraft(name, skill, files)
  return { draft, problems: problems.map((p) => ({ level: p.level, message: p.message })) }
}

/** A rule as it is in effect: on `complete`'s tip for a project, in `~/.b-aide/rules/` for yours. */
export async function ruleInEffect(scope: string, name: string): Promise<RuleDraft | null> {
  if (!name) return null
  if (isUser(scope)) {
    const folder = path.join(personalRulesDir(), name)
    if (!existsSync(path.join(folder, 'SKILL.md'))) return null
    const files = walk(folder)
      .filter((f) => f !== 'SKILL.md')
      .map((f) => ({ path: f, content: readFileSync(path.join(folder, f), 'utf8') }))
    return draftFromFiles(name, readFileSync(path.join(folder, 'SKILL.md'), 'utf8'), files).draft
  }
  const tip = await revParse(scope, await completeBranch(scope))
  if (!tip) return null
  const base = `${RULES_DIR}/${name}/`
  const paths = lines(await gitMaybe(scope, ['ls-tree', '-r', '--name-only', tip, '--', base]))
  if (!paths.includes(`${base}SKILL.md`)) return null
  const files: RuleFile[] = []
  for (const file of paths) if (file !== `${base}SKILL.md`) files.push({ path: file.slice(base.length), content: (await showFile(scope, tip, file)) ?? '' })
  return draftFromFiles(name, await showFile(scope, tip, `${base}SKILL.md`), files).draft
}

/** The rule's files on `complete`'s tip, repo-relative (what Save replaces). */
export async function ruleFilesOnComplete(dir: string, tip: string, name: string) {
  return lines(await gitMaybe(dir, ['ls-tree', '-r', '--name-only', tip, '--', `${RULES_DIR}/${name}/`]))
}

/** Your rules, as the catalog reads them. */
function userRules(): Rule[] {
  const base = personalRulesDir()
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(base, entry.name, 'SKILL.md')
    if (!entry.isDirectory() || !existsSync(file)) return []
    const parsed = parseRule(entry.name, 'personal', readFileSync(file, 'utf8'))
    return parsed.value ? [parsed.value] : []
  })
}

/** `~/.b-aide/attachments.json` whole: your rules on each project's pipes, by project key. */
export const readAllAttachments = readAttachmentsFile

/**
 * The Rules tab's list: every rule with the pipes it's on (pipeline.md, Where rules live:
 * unattached is worked out, not stored), and the open change on it.
 */
export async function listRules(scope: string): Promise<{ rules: RuleSummary[]; problem?: string }> {
  const changes = Object.values(readState(stateDir(scope)).ruleChanges)
  const changeOf = (name: string) => changes.find((c) => c.rule === name)?.id ?? null
  if (isUser(scope)) {
    const attachments = readAllAttachments()
    const projects = await Promise.all(knownProjectDirs().map(async (dir) => ({ dir, key: await attachmentKey(dir).catch(() => projectKey(dir)) })))
    // Your library's pipes list your rules as a project's pipes list its own (chunk 12)
    const library = await readCatalog(libraryDir).catch(() => null)
    return {
      rules: userRules().map((rule) => ({
        name: rule.name,
        description: rule.description,
        kind: rule.kind,
        pipes: [
          ...(library?.pipes ?? []).filter((p) => p.rules.includes(rule.name)).map((p) => ({ project: 'your library', pipe: p.id, pipeName: p.name })),
          ...projects.flatMap(({ dir, key }) =>
            Object.entries(attachments[key] ?? {})
              .filter(([, names]) => names.includes(rule.name))
              .map(([pipe]) => ({ project: path.basename(dir), pipe, pipeName: pipe })),
          ),
        ],
        change: changeOf(rule.name),
        problems: [],
      })),
    }
  }
  const catalog = await readCatalog(scope)
  if (!catalog.commit) return { rules: [], problem: `${catalog.completeBranch} has no commits yet.` }
  const rules = catalog.rules.filter((r) => r.source === 'project')
  return {
    rules: rules.map((rule) => ({
      name: rule.name,
      description: rule.description,
      kind: rule.kind,
      pipes: catalog.pipes.filter((p) => p.rules.includes(rule.name)).map((p) => ({ pipe: p.id, pipeName: p.name })),
      change: changeOf(rule.name),
      problems: catalog.problems.filter((p) => p.place.kind === 'rule' && p.place.source === 'project' && p.place.name === rule.name && p.level === 'error').map((p) => p.message),
    })),
  }
}

/** The pipes a rule is on, for its page. */
export async function pipesOf(scope: string, name: string): Promise<RuleSummary['pipes']> {
  return (await listRules(scope)).rules.find((r) => r.name === name)?.pipes ?? []
}

// ---- The draft ----

/** The draft as its files are now (or as you left it, before it has a name). */
export function readDraft(scope: string, record: RuleChangeRecord): RuleDraft {
  if (!record.name) return record.unnamed ?? emptyDraft()
  const folder = ruleFolder(scope, record.worktree, record.name)
  const files = walk(folder)
    .filter((f) => f !== 'SKILL.md')
    .map((f) => ({ path: f, content: readFileSync(path.join(folder, f), 'utf8') }))
  const skill = existsSync(path.join(folder, 'SKILL.md')) ? readFileSync(path.join(folder, 'SKILL.md'), 'utf8') : null
  return draftFromFiles(record.name, skill, files).draft ?? { ...(record.seen ?? emptyDraft()), name: record.name, files }
}

/** What `SKILL.md` says when it doesn't parse (a hand edit in the worktree): the form can't show it. */
export function draftReadProblems(scope: string, record: RuleChangeRecord) {
  if (!record.name) return []
  const folder = ruleFolder(scope, record.worktree, record.name)
  const file = path.join(folder, 'SKILL.md')
  return existsSync(file) ? draftFromFiles(record.name, readFileSync(file, 'utf8'), []).problems.filter((p) => p.level === 'error') : []
}

/** Writes a draft into its folder, whole: renamed, the old folder goes. Returns the record's new name. */
export function writeDraft(scope: string, record: RuleChangeRecord, draft: RuleDraft): string {
  if (!draft.name) {
    record.unnamed = draft
    return ''
  }
  if (record.name && record.name !== draft.name) rmSync(ruleFolder(scope, record.worktree, record.name), { recursive: true, force: true })
  const folder = ruleFolder(scope, record.worktree, draft.name)
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  writeFileSync(path.join(folder, 'SKILL.md'), skillText(draft))
  for (const file of draft.files) {
    const target = path.join(folder, file.path)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, file.content)
  }
  delete record.unnamed
  return draft.name
}

/** A file in the rule's folder, inside it and never `SKILL.md`. */
export function ruleFilePath(scope: string, record: RuleChangeRecord, file: string) {
  const rel = file.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!rel || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.split('/').includes('..')) throw new Error(`\`${file}\` isn't a path inside the rule's folder.`)
  if (rel === 'SKILL.md') throw new Error('SKILL.md is written by write_rule.')
  return { rel, full: path.join(ruleFolder(scope, record.worktree, record.name), rel) }
}

// ---- The working folder ----

/** Makes a change's working folder: a worktree detached at `complete`'s tip, or a folder for your rules with the rule copied in. */
export async function openWorkspace(scope: string, id: string, rule: string | null): Promise<{ worktree: string; base: string | null }> {
  if (isUser(scope)) {
    const worktree = path.join(configDir, 'drafts', id)
    mkdirSync(worktree, { recursive: true })
    if (rule) {
      const from = path.join(personalRulesDir(), rule)
      for (const file of walk(from)) {
        const target = path.join(worktree, rule, file)
        mkdirSync(path.dirname(target), { recursive: true })
        writeFileSync(target, readFileSync(path.join(from, file)))
      }
    }
    return { worktree, base: null }
  }
  const tip = await revParse(scope, await completeBranch(scope))
  if (!tip) throw new Error('The project’s complete branch has no commits yet.')
  const worktree = worktreePath(scope, `rule-${id}`)
  if (!existsSync(worktree)) {
    mkdirSync(path.dirname(worktree), { recursive: true })
    await git(scope, ['worktree', 'add', '--quiet', '--detach', worktree, tip])
  }
  return { worktree, base: tip }
}

export async function closeWorkspace(scope: string, worktree: string) {
  if (!isUser(scope)) await gitMaybe(scope, ['worktree', 'remove', '--force', worktree])
  rmSync(worktree, { recursive: true, force: true })
  if (!isUser(scope)) await gitMaybe(scope, ['worktree', 'prune'])
}

/** A rule folder's tree at a commit (`null` when it isn't there), to tell whether it changed. */
const treeAt = (dir: string, rev: string, name: string) => gitMaybe(dir, ['rev-parse', '--verify', '--quiet', `${rev}:${RULES_DIR}/${name}`])

/**
 * Takes `complete` in (decided 2026-12-10: before every turn and at Save): the worktree moves to
 * `complete`'s tip with the draft kept as it is. Returns what to tell the legislator when the rule
 * itself changed on `complete` since the draft's base, so it redoes its change on the new version.
 */
export async function takeComplete(scope: string, record: RuleChangeRecord): Promise<string | null> {
  if (isUser(scope) || !record.base) return null
  const tip = await revParse(scope, await completeBranch(scope))
  if (!tip || tip === record.base) return null
  const names = [...new Set([record.rule, record.name].filter((n): n is string => Boolean(n)))]
  const moved: string[] = []
  for (const name of names) if ((await treeAt(scope, record.base, name)) !== (await treeAt(scope, tip, name))) moved.push(name)
  // Keep the draft's files, move the worktree, and put them back
  const kept = record.name ? walk(ruleFolder(scope, record.worktree, record.name)).map((f) => ({ f, content: readFileSync(path.join(ruleFolder(scope, record.worktree, record.name), f)) })) : []
  await git(record.worktree, ['checkout', '--quiet', '-f', '--detach', tip])
  if (record.name) {
    const folder = ruleFolder(scope, record.worktree, record.name)
    rmSync(folder, { recursive: true, force: true })
    for (const { f, content } of kept) {
      mkdirSync(path.dirname(path.join(folder, f)), { recursive: true })
      writeFileSync(path.join(folder, f), content)
    }
  }
  const base = record.base
  updateState(stateDir(scope), (s) => {
    const r = s.ruleChanges[record.id]
    if (r) r.base = tip
  })
  record.base = tip
  if (!moved.length) return null
  const log = await gitMaybe(scope, ['log', '--format=%h %s', `${base}..${tip}`, '--', ...moved.map((n) => `${RULES_DIR}/${n}`)])
  return `${moved.map((n) => `\`${n}\``).join(' and ')} changed on complete since this change began:\n\n${log ?? ''}\n\nYour draft is kept as it was. Compare it with the version in effect now, and redo your change on that version before the user saves.`
}

/** Whether a path exists, for the user's folder. */
export const isFolder = (p: string) => existsSync(p) && statSync(p).isDirectory()
