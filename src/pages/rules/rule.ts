import type { SelectOption } from '@ui'
import type { RuleStep } from '../../../shared/pipeline'
import { emptyDraft, type RuleDraft, type RuleFile, type RuleKind } from '../../../shared/rule-draft'

/**
 * The rule page's form (planning/pipeline-build.md, chunk 9): a rule's draft as fields the form
 * edits, `steps` as rows and `paths` and `tools` as text. It goes to the server as a draft, which
 * writes it into the legislator's worktree, so both of you edit the same files.
 */

export type RuleStepType = 'run' | 'confirm'
export type FormStep = { type: RuleStepType; text: string }

export type RuleForm = {
  name: string
  description: string
  kind: RuleKind
  body: string
  /** MCP servers an agentic rule needs, comma-separated. */
  tools: string
  steps: FormStep[]
  /** A mechanical rule's globs, one per line. */
  paths: string
  files: RuleFile[]
}

export const STEP_TYPE_OPTIONS: SelectOption[] = [
  { label: 'Run command', value: 'run' },
  { label: 'Confirm', value: 'confirm' },
]

export const emptyStep = (): FormStep => ({ type: 'run', text: '' })

export function draftToForm(draft: RuleDraft): RuleForm {
  return {
    name: draft.name,
    description: draft.description,
    kind: draft.kind,
    body: draft.body,
    tools: draft.tools.join(', '),
    steps: draft.steps.map((s) => ('run' in s ? { type: 'run', text: s.run } : { type: 'confirm', text: s.confirm })),
    paths: draft.paths.join('\n'),
    files: draft.files.map((f) => ({ ...f })),
  }
}

export function formToDraft(form: RuleForm): RuleDraft {
  const base = emptyDraft(form.kind)
  const steps: RuleStep[] = form.steps.map((s) => (s.type === 'confirm' ? { confirm: s.text } : { run: s.text }))
  return form.kind === 'agentic'
    ? { ...base, name: form.name.trim(), description: form.description.trim(), body: form.body, tools: form.tools.split(',').map((t) => t.trim()).filter(Boolean), files: form.files }
    : { ...base, name: form.name.trim(), description: form.description.trim(), steps, paths: form.paths.split('\n').map((p) => p.trim()).filter(Boolean), files: form.files }
}

export const emptyForm = (): RuleForm => draftToForm(emptyDraft())
