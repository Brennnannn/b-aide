import { existsSync } from 'node:fs'
import path from 'node:path'
import { SLUG } from '../../shared/pipeline'
import { parseDraft, skillText, STEP_VARIABLES, type RuleDraft } from '../../shared/rule-draft'
import { runCommand } from '../worktree'
import { listRules, isUser } from './store'

/**
 * `write_rule`'s checks, also run at Save (planning/pipeline-build.md, chunk 9; decided
 * 2026-12-10: no `try_rule`, since a mechanical rule may reach outside the repo, so nothing is run
 * to check it). Every problem comes back at once. Errors refuse the write; warnings are notes
 * shown to you and the legislator.
 *
 * For each `run:` step: its syntax (`sh -n`, which reads without running), that every
 * `$B_AIDE_…` it uses exists, and (a warning) that the commands it starts with exist here.
 */

export type DraftProblem = { level: 'error' | 'warning'; message: string }

/** Words that start a command segment but aren't programs to look up. */
const SHELL_WORDS = new Set(
  'if then else elif fi for while until do done case esac in function select time ! { } [ [[ ]] test echo printf cd export local return exit true false set unset shift read eval source . : exec wait trap command type alias let declare readonly'.split(
    ' ',
  ),
)

const LEADING = new Set(['if', 'elif', 'while', 'until', '!', 'time', '{', 'then', 'do', 'else', 'exec', 'command'])

/** The first word of each command segment, roughly: after `;`, `&&`, `||`, `|`, a newline, `$(` or a keyword. */
function commandWords(command: string): string[] {
  const words: string[] = []
  // Quoted text isn't a command
  const bare = command.replace(/'[^']*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""')
  for (const segment of bare.split(/;|&&|\|\||\||\n|\$\(|`|\(|\bthen\b|\bdo\b|\belse\b/)) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean)
    let i = 0
    // Assignments and words that lead into a command (`if grep …`, `! test …`) are passed over
    while (i < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!) || LEADING.has(tokens[i]!))) i++
    const word = tokens[i]
    if (!word || SHELL_WORDS.has(word) || /^[$"'<>&0-9)}\]]/.test(word) || word.startsWith('-')) continue
    words.push(word)
  }
  return [...new Set(words)]
}

async function stepProblems(run: string, n: number, cwd: string): Promise<DraftProblem[]> {
  const problems: DraftProblem[] = []
  const syntax = await runCommand(`sh -n -c "$B_AIDE_STEP"`, cwd, { B_AIDE_STEP: run })
  if (syntax.code !== 0) problems.push({ level: 'error', message: `Step ${n} isn’t valid shell: ${syntax.output.trim().replace(/^sh: -c: /, '') || `sh -n exited ${syntax.code}`}` })
  for (const match of run.matchAll(/\$\{?(B_AIDE_[A-Z0-9_]+)/g)) {
    if (!STEP_VARIABLES.includes(match[1]!)) problems.push({ level: 'error', message: `Step ${n} uses \`$${match[1]}\`, which B-aide doesn’t set. It sets ${STEP_VARIABLES.map((v) => `\`${v}\``).join(', ')}, and \`PORT\`.` })
  }
  if (syntax.code === 0) {
    for (const word of commandWords(run)) {
      if (word.includes('/')) {
        if (!existsSync(path.join(cwd, word))) problems.push({ level: 'warning', message: `Step ${n} runs \`${word}\`, which isn’t in the project at that path (steps run from the worktree’s root).` })
        continue
      }
      const found = await runCommand(`command -v "$B_AIDE_WORD"`, cwd, { B_AIDE_WORD: word })
      if (found.code !== 0) problems.push({ level: 'warning', message: `Step ${n} runs \`${word}\`, which isn’t on this machine’s PATH: the step will fail here unless it’s installed.` })
    }
  }
  return problems
}

/**
 * Every problem with a draft: its file reads back as written, it has a slug name unique in its
 * scope, a description, and steps that pass the checks above. `rule` is the rule it changes
 * (`null` for a new one); `cwd` is the worktree, where steps would run.
 */
export async function checkDraft(scope: string, rule: string | null, draft: RuleDraft, cwd: string): Promise<DraftProblem[]> {
  const problems: DraftProblem[] = []
  if (!draft.name) return [{ level: 'error', message: 'It needs a name: lowercase letters, digits and dashes, like `color-tokens`. It’s the folder name pipes attach it by.' }]
  if (!SLUG.test(draft.name)) problems.push({ level: 'error', message: `\`${draft.name}\` isn’t a valid name: use lowercase letters, digits and dashes.` })
  if (!draft.description.trim()) problems.push({ level: 'error', message: 'It needs a description: what it’s for, which you and the agents read.' })
  if (draft.name !== rule && (await listRules(scope)).rules.some((r) => r.name === draft.name)) {
    problems.push({ level: 'error', message: `There’s already a rule named \`${draft.name}\`${isUser(scope) ? ' of yours' : ' in this project'}.` })
  }
  for (const file of draft.files) if (file.path === 'SKILL.md') problems.push({ level: 'error', message: 'A file can’t be named SKILL.md: that’s the rule itself.' })
  if (draft.kind === 'mechanical') {
    for (const p of draft.paths) if (p.startsWith('/') || p.split('/').includes('..')) problems.push({ level: 'error', message: `\`paths:\` globs are relative to the project, inside it: \`${p}\` isn’t.` })
    for (const [i, step] of draft.steps.entries()) if ('run' in step) problems.push(...(await stepProblems(step.run, i + 1, cwd)))
  }
  // It reads back as written: the same parse every run uses
  const parsed = parseDraft(draft.name, skillText(draft), draft.files)
  for (const p of parsed.problems) if (!problems.some((q) => q.message === p.message)) problems.push({ level: p.level, message: p.message })
  return problems
}

/** Problems as the legislator reads them. */
export const problemsText = (problems: DraftProblem[]) => problems.map((p) => `- ${p.level === 'error' ? 'Error' : 'Note'}: ${p.message}`).join('\n')
