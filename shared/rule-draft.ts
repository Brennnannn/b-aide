/**
 * A rule as the rule page and the legislator edit it (planning/pipeline-build.md, chunk 9): the
 * fields of `b-aide/rules/<name>/SKILL.md` plus the folder's other files, how it's written back
 * to text, and which fields differ between two versions. Shared by the local API and the UI. No
 * Node or DOM imports.
 */

import { parseRule, type Rule, type RuleStep } from './pipeline'

export type RuleKind = 'agentic' | 'mechanical'

/** A file in the rule's folder besides `SKILL.md`, such as a check's script; `path` is relative to the folder. */
export type RuleFile = { path: string; content: string }

/**
 * A rule's whole folder as fields. `body` and `tools` are an agentic rule's; `steps` and `paths`
 * a mechanical one's. The kind is still the file's shape: writing it back writes only its own fields.
 */
export type RuleDraft = {
  name: string
  description: string
  kind: RuleKind
  body: string
  tools: string[]
  steps: RuleStep[]
  paths: string[]
  files: RuleFile[]
}

export const emptyDraft = (kind: RuleKind = 'agentic'): RuleDraft => ({ name: '', description: '', kind, body: '', tools: [], steps: [], paths: [], files: [] })

export function draftOf(rule: Rule, files: RuleFile[]): RuleDraft {
  return rule.kind === 'agentic'
    ? { ...emptyDraft('agentic'), name: rule.name, description: rule.description, body: rule.body, tools: rule.tools, files }
    : { ...emptyDraft('mechanical'), name: rule.name, description: rule.description, steps: rule.steps, paths: rule.paths, files }
}

/** A YAML scalar: plain where that reads back the same, else single-quoted, or `|` block text over several lines. */
function scalar(text: string, indent: string): string {
  if (text.includes('\n')) return `|\n${text.replace(/\s+$/, '').split('\n').map((line) => (line ? indent + '  ' + line : '')).join('\n')}`
  const plain = /^[A-Za-z0-9_./$][^:#'"\[\]{},&*!|>%@`]*$/.test(text) && !/\s$/.test(text) && !/^(true|false|null|~|-?\d+(\.\d+)?)$/.test(text)
  return plain ? text : `'${text.replace(/'/g, "''")}'`
}

const list = (items: string[]) => `[${items.map((i) => scalar(i, '')).join(', ')}]`

/** `SKILL.md`'s text for a draft: frontmatter, then the body for an agentic rule. */
export function skillText(draft: RuleDraft): string {
  const lines = ['---', `name: ${draft.name}`, `description: ${scalar(draft.description, '')}`]
  if (draft.kind === 'mechanical') {
    lines.push('steps:')
    for (const step of draft.steps) lines.push('run' in step ? `  - run: ${scalar(step.run, '    ')}` : `  - confirm: ${scalar(step.confirm, '    ')}`)
    if (draft.paths.length) lines.push(`paths: ${list(draft.paths)}`)
  } else if (draft.tools.length) lines.push(`tools: ${list(draft.tools)}`)
  lines.push('---')
  return lines.join('\n') + '\n' + (draft.kind === 'agentic' ? draft.body.trim() + '\n' : '')
}

/** Reads a draft back from `SKILL.md`'s text, with what's wrong (the same parse every run uses). */
export function parseDraft(name: string, text: string, files: RuleFile[]) {
  const parsed = parseRule(name, 'project', text)
  return { draft: parsed.value ? draftOf(parsed.value, files) : null, problems: parsed.problems }
}

/** The fields as a change reports them. */
export const RULE_FIELDS = {
  name: 'Name',
  description: 'Description',
  kind: 'Kind',
  body: 'Instructions',
  tools: 'Tools',
  steps: 'Steps',
  paths: 'Paths',
  files: 'Files',
} as const

export type RuleField = keyof typeof RULE_FIELDS

/** A field's value as text, for comparing and for showing before and after. */
export function fieldText(draft: RuleDraft, field: RuleField): string {
  switch (field) {
    case 'steps':
      return draft.kind === 'mechanical' ? draft.steps.map((s, i) => `${i + 1}. ${'run' in s ? s.run : `Confirm: ${s.confirm}`}`).join('\n') : ''
    case 'paths':
      return draft.kind === 'mechanical' ? draft.paths.join('\n') : ''
    case 'tools':
      return draft.kind === 'agentic' ? draft.tools.join(', ') : ''
    case 'body':
      return draft.kind === 'agentic' ? draft.body.trim() : ''
    case 'files':
      return [...draft.files]
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((f) => `── ${f.path}\n${f.content}`)
        .join('\n\n')
    default:
      return String(draft[field])
  }
}

/** The fields that differ between two versions. Code computes this; no agent reports it. */
export function changedFields(before: RuleDraft, after: RuleDraft): RuleField[] {
  return (Object.keys(RULE_FIELDS) as RuleField[]).filter((field) => fieldText(before, field) !== fieldText(after, field))
}

/** The `B_AIDE_*` variables a step may use (planning/rules.md, Command contract, recast for units). */
export const STEP_VARIABLES = ['B_AIDE_BASE', 'B_AIDE_CHANGED_FILES', 'B_AIDE_NODES', 'B_AIDE_UNIT', 'B_AIDE_PIPE', 'B_AIDE_ARTIFACT']
