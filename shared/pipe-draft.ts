/**
 * A pipe as its page and the plumber edit it (planning/pipeline-build.md, chunk 11): the fields of
 * `b-aide/pipes/<id>/pipe.md`, its `icon.svg`, and your own rules attached to it (kept in
 * `~/.b-aide/attachments.json`, not the repo); how it's written back to text, and which fields
 * differ between two versions. Shared by the local API and the UI. No Node or DOM imports.
 */

import { PIPE_DEFAULTS, SIGN_OFF, type CopiedFrom, type Pipe, type TurnLimit } from './pipeline'

export type PipeKind = Pipe['kind']

export type PipeDraft = {
  name: string
  kind: PipeKind
  /** An agent pipe's base prompt. */
  prompt: string
  tools: string[]
  model: string
  effort: string
  maxTurns: TurnLimit
  /** Project rules it lists: its `rules:`. */
  rules: string[]
  /** Your rules attached to it, from `~/.b-aide/attachments.json`: written there at Save, never committed. */
  mine: string[]
  /** Any CSS colour, or `''` for none. */
  color: string
  /** `icon.svg`'s text, or `''` for none. */
  icon: string
  copiedFrom: CopiedFrom | null
}

export const emptyPipeDraft = (kind: PipeKind = 'agent'): PipeDraft => ({
  name: kind === 'sign-off' ? 'Sign-off' : '',
  kind,
  prompt: '',
  tools: [...PIPE_DEFAULTS.tools],
  model: PIPE_DEFAULTS.model,
  effort: PIPE_DEFAULTS.effort,
  maxTurns: { ...PIPE_DEFAULTS.maxTurns },
  rules: [],
  mine: [],
  color: '',
  icon: '',
  copiedFrom: null,
})

export function pipeDraftOf(pipe: Pipe, icon: string | null, mine: string[]): PipeDraft {
  const base = { ...emptyPipeDraft(pipe.kind), name: pipe.name, rules: pipe.rules, mine, color: pipe.color ?? '', icon: icon ?? '', copiedFrom: pipe.copiedFrom }
  if (pipe.kind === 'agent') return { ...base, prompt: pipe.prompt, tools: pipe.tools, model: pipe.model, effort: pipe.effort, maxTurns: pipe.maxTurns }
  if (pipe.kind === 'sign-off') return { ...base, model: pipe.model, effort: pipe.effort, maxTurns: pipe.maxTurns }
  return base
}

/** A pipe's ID from its first name: a lowercase slug (pipeline.md, Every pipe). Fixed once saved. */
export const pipeIdOf = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/** A YAML scalar: plain where that reads back the same, else double-quoted (JSON's quoting is YAML's). */
const scalar = (s: string) => (/^[A-Za-z0-9][A-Za-z0-9 _.()/-]*$/.test(s) && !/^(true|false|null|yes|no|~|[0-9.]+)$/i.test(s) && !/\s$/.test(s) ? s : JSON.stringify(s))
const list = (items: string[]) => `[${items.map(scalar).join(', ')}]`

/** `pipe.md`'s text: the format's fields in its order, the PIPE_DEFAULTS written out, then an agent pipe's prompt. */
export function pipeText(d: PipeDraft): string {
  const lines = ['---']
  if (d.kind !== 'sign-off') lines.push(`name: ${scalar(d.name)}`, `kind: ${d.kind}`)
  if (d.kind === 'agent') lines.push(`tools: ${list(d.tools)}`)
  if (d.kind !== 'mechanical') lines.push(`model: ${scalar(d.model)}`, `effort: ${scalar(d.effort)}`, `maxTurns: { base: ${d.maxTurns.base}, perNode: ${d.maxTurns.perNode}, cap: ${d.maxTurns.cap} }`)
  lines.push(`rules: ${list(d.rules)}`)
  if (d.color.trim()) lines.push(`color: ${JSON.stringify(d.color.trim())}`)
  if (d.copiedFrom) lines.push(`copiedFrom: { library: ${scalar(d.copiedFrom.library)}, version: ${scalar(d.copiedFrom.version)} }`)
  lines.push('---')
  return lines.join('\n') + '\n' + (d.kind === 'agent' ? d.prompt.trim() + '\n' : '')
}

/** The fields as a change reports them. */
export const PIPE_FIELDS = {
  name: 'Name',
  kind: 'Kind',
  prompt: 'Prompt',
  tools: 'Tools',
  model: 'Model',
  effort: 'Effort',
  maxTurns: 'Turns',
  rules: 'Project rules',
  mine: 'Your rules',
  color: 'Colour',
  icon: 'Icon',
} as const

export type PipeField = keyof typeof PIPE_FIELDS

/** The fields a kind has. */
export function fieldsOf(kind: PipeKind): PipeField[] {
  if (kind === 'mechanical') return ['name', 'kind', 'rules', 'mine', 'color', 'icon']
  if (kind === 'sign-off') return ['model', 'effort', 'maxTurns', 'rules', 'mine', 'color', 'icon']
  return Object.keys(PIPE_FIELDS) as PipeField[]
}

export function pipeFieldText(d: PipeDraft, field: PipeField): string {
  switch (field) {
    case 'tools':
    case 'rules':
    case 'mine':
      return [...d[field]].sort().join(', ')
    case 'maxTurns':
      return `${d.maxTurns.base} + ${d.maxTurns.perNode} per node, cap ${d.maxTurns.cap}`
    case 'prompt':
      return d.prompt.trim()
    default:
      return String(d[field]).trim()
  }
}

/** The fields that differ between two versions. Code computes this; no agent reports it. */
export function changedPipeFields(before: PipeDraft, after: PipeDraft): PipeField[] {
  return fieldsOf(after.kind).filter((f) => pipeFieldText(before, f) !== pipeFieldText(after, f))
}

/** One line per changed field, for a Save's commit body ("Tools: +Bash", "Prompt changed"). */
export function changeLines(before: PipeDraft | null, after: PipeDraft): string[] {
  if (!before) return [`Added ${after.kind === 'sign-off' ? 'Sign-off’s settings' : `${after.name}, an ${after.kind} pipe`}.`]
  const delta = (a: string[], b: string[]) => [...b.filter((x) => !a.includes(x)).map((x) => `+${x}`), ...a.filter((x) => !b.includes(x)).map((x) => `-${x}`)].join(' ')
  return changedPipeFields(before, after).flatMap((f) => {
    if (f === 'mine') return [] // yours aren't in the repo
    if (f === 'name') return [`Renamed from ${before.name} to ${after.name}.`]
    if (f === 'tools' || f === 'rules') return [`${PIPE_FIELDS[f]}: ${delta(before[f], after[f])}.`]
    if (f === 'prompt' || f === 'icon') return [`${PIPE_FIELDS[f]} changed.`]
    if (f === 'color') return [after.color ? `Colour: ${after.color}.` : 'Colour removed.']
    return [`${PIPE_FIELDS[f]}: ${pipeFieldText(before, f)} → ${pipeFieldText(after, f)}.`]
  })
}

export const isSignOff = (id: string | null) => id === SIGN_OFF
