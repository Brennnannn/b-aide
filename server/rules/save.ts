import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { RuleDraft } from '../../shared/rule-draft'
import { skillText } from '../../shared/rule-draft'
import { readSettings, writeJsonAtomic } from '../config'
import { AdvanceError, advance, checkedOutBranches, commitMessage, commitTree, gitMaybe, lines, revParse, showFile, type FileChange } from '../git'
import { completeBranch } from '../endeavors/store'
import { attachmentsFile, personalRulesDir, pipesDir, RULES_DIR } from '../pipeline/catalog'
import { onRuleSaved, onRuleChangeCancelled } from '../pipeline/runner'
import { agentName, isRunning } from '../agents/sessions'
import { updateState, type RuleChangeRecord } from '../state'
import { checkDraft, problemsText } from './checks'
import { applyForm, changeRecord, closeChange, forKey, noteToLegislator } from './legislator'
import { isUser, readAllAttachments, readDraft, ruleFilesOnComplete, stateDir, takeComplete } from './store'
import { emit } from '../events'
import { commitLibraryChanges, libraryDir } from '../library/repo'

/**
 * Save and Cancel on a rule change (decided 2026-12-10, chunk 9). Save is one commit on
 * `complete` per change, made from `complete`'s tip as it is then plus the draft (so a `complete`
 * that moved meanwhile costs nothing, unless the rule itself changed there: then the legislator
 * redoes its change first), moved by compare-and-swap with `advance()`. A rename or delete
 * rewrites the `rules:` lists of the pipes that name the rule in the same commit. Your own rules
 * are files: Save writes them into `~/.b-aide/rules/` and your attachments.
 *
 * A saved rule needs nothing else to take effect: every run reads rules from `complete`'s tip.
 */

/** `rules: [...]` in a `pipe.md`'s frontmatter, rewritten (flow or block list); the rest of the file stays as written. */
export function rewriteRulesList(text: string, change: (rules: string[]) => string[]): string {
  const lines = text.split('\n')
  if (lines[0]?.trim() !== '---') return text
  const end = lines.indexOf('---', 1)
  if (end < 0) return text
  for (let i = 1; i < end; i++) {
    const m = lines[i]!.match(/^rules:\s*(.*)$/)
    if (!m) continue
    let rules: string[] = []
    let count = 1
    if (m[1]!.startsWith('[')) rules = m[1]!.replace(/^\[|\]\s*$/g, '').split(',').map((r) => r.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
    else
      while (i + count < end && /^\s+-\s/.test(lines[i + count]!)) {
        rules.push(lines[i + count]!.replace(/^\s+-\s+/, '').trim().replace(/^['"]|['"]$/g, ''))
        count++
      }
    lines.splice(i, count, `rules: [${change(rules).join(', ')}]`)
    return lines.join('\n')
  }
  return text
}

const subject = (r: RuleChangeRecord, draft: RuleDraft) =>
  r.deleting ? `Rule: delete ${r.rule}` : !r.rule ? `Rule: add ${draft.name}` : r.rule !== draft.name ? `Rule: rename ${r.rule} to ${draft.name}` : `Rule: change ${draft.name}`

const lastReply = (r: RuleChangeRecord) => [...r.turns].reverse().find((t) => t.kind === 'legislator')?.text

/** The changes a Save makes on `complete`: the rule's folder replaced, and the pipes' lists on a rename or delete. */
async function changesOnComplete(dir: string, tip: string, r: RuleChangeRecord, draft: RuleDraft): Promise<{ changes: FileChange[]; pipes: string[] }> {
  const changes: FileChange[] = []
  const old = r.rule ? await ruleFilesOnComplete(dir, tip, r.rule) : []
  const next = r.deleting ? [] : [{ path: `${RULES_DIR}/${draft.name}/SKILL.md`, content: skillText(draft) }, ...draft.files.map((f) => ({ path: `${RULES_DIR}/${draft.name}/${f.path}`, content: f.content }))]
  for (const file of old) if (!next.some((n) => n.path === file)) changes.push({ path: file, content: null })
  changes.push(...next)
  const pipes: string[] = []
  if (r.rule && (r.deleting || draft.name !== r.rule)) {
    for (const entry of lines(await gitMaybe(dir, ['ls-tree', '--name-only', tip, `${pipesDir(dir)}/`]))) {
      const file = `${entry}/pipe.md`
      const text = await showFile(dir, tip, file)
      if (text === null) continue
      const rewritten = rewriteRulesList(text, (rules) => (r.deleting ? rules.filter((n) => n !== r.rule) : rules.map((n) => (n === r.rule ? draft.name : n))))
      if (rewritten !== text) {
        changes.push({ path: file, content: rewritten })
        pipes.push(path.posix.basename(entry))
      }
    }
  }
  return { changes, pipes }
}

/** Uncommitted files in the project folder (where `complete` is checked out) among `paths`. */
async function dirtyFiles(dir: string, branch: string, paths: string[]) {
  const folder = (await checkedOutBranches(dir)).get(branch)
  if (!folder) return []
  return lines(await gitMaybe(folder, ['status', '--porcelain', '--', ...paths])).map((l) => l.slice(3))
}

/**
 * Save: your form into the draft, `complete` taken in, the checks, then the commit. Refused, with
 * why, when the checks fail, when the rule changed on `complete` since (the legislator redoes it),
 * or when the project folder has uncommitted changes to the same files.
 */
export async function saveChange(scope: string, id: string, form?: RuleDraft): Promise<{ commit: string | null }> {
  const sd = stateDir(scope)
  if (isRunning(sd, forKey(id))) throw new Error('The legislator is working: wait for its reply before you save.')
  applyForm(scope, id, form)
  const r = changeRecord(scope, id)
  if (!r) throw new Error('That change has been saved or cancelled.')
  const note = await takeComplete(scope, r)
  if (note) {
    await noteToLegislator(scope, id, note)
    throw new Error(`The rule changed on complete since this change began, so it wasn’t saved: the legislator is redoing its change on the new version.`)
  }
  const draft = readDraft(scope, r)
  if (!r.deleting) {
    const problems = await checkDraft(scope, r.rule, draft, r.worktree)
    if (problems.some((p) => p.level === 'error')) throw new Error(`Not saved:\n${problemsText(problems.filter((p) => p.level === 'error'))}`)
  }
  const name = r.deleting ? r.rule! : draft.name
  let commit: string | null = null
  if (isUser(scope)) commit = await saveUserRule(r, draft)
  else commit = await commitRuleChange(scope, r, draft)

  const started = r.started
  await closeChange(scope, id)
  if (started?.kind === 'escalation') await onRuleSaved(started.project, started.pipe, started.unit, r.rule ?? name, commit, r.deleting ? 'deleted' : r.rule && r.rule !== name ? `renamed to \`${name}\`` : 'changed')
  if (started?.kind === 'suggestion') {
    updateState(started.project, (s) => {
      const g = s.suggestions.find((x) => x.id === started.suggestion)
      if (g) g.state = 'done'
    })
    emit({ type: 'endeavor', project: started.project, root: started.root })
  }
  return { commit }
}

async function commitRuleChange(dir: string, r: RuleChangeRecord, draft: RuleDraft): Promise<string> {
  const branch = await completeBranch(dir)
  const model = readSettings().agents.legislator.model
  const trailers = [`B-aide-Rule: ${r.deleting ? r.rule : draft.name}`]
  if (r.started?.kind === 'escalation') trailers.push(`B-aide-Prompted-By: ${r.started.pipe} on ${r.started.unit}`)
  if (r.started?.kind === 'suggestion') trailers.push(`B-aide-Prompted-By: suggestion ${r.started.suggestion} (${r.started.label})`)
  const legislated = r.turns.some((t) => t.kind === 'legislator')
  for (let attempt = 0; ; attempt++) {
    const tip = await revParse(dir, branch)
    if (!tip) throw new Error(`${branch} has no commits.`)
    const { changes, pipes } = await changesOnComplete(dir, tip, r, draft)
    const body = [lastReply(r), pipes.length ? `${r.deleting ? 'Taken out of' : 'Renamed in'} the pipes that list it: ${pipes.join(', ')}.` : ''].filter(Boolean).join('\n\n')
    const message = commitMessage(subject(r, draft), { body, trailers, ...(legislated ? { agent: agentName(model) } : {}) })
    const commit = await commitTree(dir, tip, changes, message)
    if (!commit) throw new Error('Nothing to save: the draft is the rule as it is on complete. Cancel to close the change.')
    try {
      await advance(dir, branch, tip, commit)
      return commit
    } catch (error) {
      if (error instanceof AdvanceError && error.reason === 'moved' && attempt === 0) continue
      if (error instanceof AdvanceError && error.reason === 'worktree') {
        const dirty = await dirtyFiles(dir, branch, changes.map((c) => c.path))
        throw new Error(
          dirty.length
            ? `Not saved: your project folder has uncommitted changes to ${dirty.map((f) => `\`${f}\``).join(', ')}, which this change writes. Commit or stash them there, then Save again.`
            : `Not saved: ${error.message}`,
        )
      }
      throw error
    }
  }
}

/**
 * Your rule: its folder replaced in `~/.b-aide/rules/`, your attachments and your library's pipes
 * that list it renamed or cleared with it, all one commit in your library (chunk 12).
 */
async function saveUserRule(r: RuleChangeRecord, draft: RuleDraft): Promise<string | null> {
  const base = personalRulesDir()
  if (r.rule) rmSync(path.join(base, r.rule), { recursive: true, force: true })
  if (!r.deleting) {
    const folder = path.join(base, draft.name)
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
    writeFileSync(path.join(folder, 'SKILL.md'), skillText(draft))
    for (const f of draft.files) {
      mkdirSync(path.dirname(path.join(folder, f.path)), { recursive: true })
      writeFileSync(path.join(folder, f.path), f.content)
    }
  }
  if (r.rule && (r.deleting || r.rule !== draft.name) && existsSync(attachmentsFile())) {
    const all = readAllAttachments()
    for (const pipes of Object.values(all)) for (const [pipe, names] of Object.entries(pipes)) pipes[pipe] = r.deleting ? names.filter((n) => n !== r.rule) : names.map((n) => (n === r.rule ? draft.name : n))
    writeJsonAtomic(attachmentsFile(), all)
  }
  const renamed = r.rule && (r.deleting || r.rule !== draft.name) ? r.rule : null
  if (renamed) {
    const pipes = path.join(libraryDir, 'pipes')
    for (const entry of existsSync(pipes) ? readdirSync(pipes, { withFileTypes: true }) : []) {
      const file = path.join(pipes, entry.name, 'pipe.md')
      if (!entry.isDirectory() || !existsSync(file)) continue
      const text = readFileSync(file, 'utf8')
      const next = rewriteRulesList(text, (names) => (r.deleting ? names.filter((n) => n !== renamed) : names.map((n) => (n === renamed ? draft.name : n))))
      if (next !== text) writeFileSync(file, next)
    }
  }
  return commitLibraryChanges(subject(r, draft), lastReply(r))
}

/** Cancel: the change and its draft go; an escalated run is told, and stays escalated; an accepted suggestion is open again. */
export async function cancelChange(scope: string, id: string) {
  const r = changeRecord(scope, id)
  if (!r) return
  await closeChange(scope, id)
  if (r.started?.kind === 'escalation' && r.rule) await onRuleChangeCancelled(r.started.project, r.started.pipe, r.started.unit, r.rule)
  if (r.started?.kind === 'suggestion') {
    const { project, suggestion, root } = r.started
    updateState(project, (s) => {
      const g = s.suggestions.find((x) => x.id === suggestion)
      if (g) {
        g.state = 'open'
        delete g.change
      }
    })
    emit({ type: 'endeavor', project, root })
  }
}
