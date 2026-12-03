import { Bot, ChevronLeft, Terminal } from 'lucide-react'
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Alert,
  Button,
  CheckboxField,
  Disclosure,
  FormArray,
  FormField,
  FormWrapper,
  Frame,
  SelectField,
  matchesPattern,
  required,
  useArrayFieldPath,
  useFormFull,
  useHeaderBumpCtx,
} from '@ui'
import { useStatus } from '../../lib/status-context'
import {
  EFFORT_OPTIONS,
  MODEL_OPTIONS,
  RULE_FIELDS,
  STEP_TYPE_OPTIONS,
  changedFields,
  emptyRule,
  fieldText,
  emptyStep,
  formToRule,
  ruleToForm,
  type RuleField,
  type RuleForm,
  type RuleKind,
  type RuleScope,
  type RuleStepType,
} from './rule'
import { isRuleScope, ruleTabs, type RuleTab } from './rules-nav'
import { LegislatorChat } from './legislator-chat'
import { TRIED_FIELDS, isTriable, type LegislatorTurn, type RuleChange } from './rule-change'
import { sampleLegislator, sampleRuleChange } from './sample-rule-changes'
import { useSampleRules } from './sample-rules'
import { sampleSuggestions, suggestionChange } from './sample-suggestions'

/** A rule's name is its folder name, so it's kebab-case. */
const ruleName = matchesPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase letters, numbers and dashes, like color-tokens')

const TYPE_OPTIONS = ruleTabs.map(({ tab, label }) => ({ label, value: tab }))

/**
 * Create a rule (`/rules/new?scope=&type=`): a blank form that starts on the scope and type you
 * came from, with the type picked first, beside a legislator ready to draft it with you. A new
 * project rule starts in the first known project. With `?suggestion=` (an accepted `suggest_rule`
 * for a new rule), the legislator has already drafted it from the suggestion.
 */
export function NewRulePage() {
  const [params] = useSearchParams()
  const { status } = useStatus()
  if (!status) return null

  const scopeParam = params.get('scope') ?? undefined
  const scope: RuleScope = isRuleScope(scopeParam) ? scopeParam : 'project'
  const type = ruleTabs.find((entry) => entry.tab === params.get('type'))?.tab ?? 'shared'
  const project = scope === 'project' ? (status.projects[0]?.dir ?? '') : null

  // An accepted suggestion for a new rule arrives already started, with the legislator's draft
  const suggestion = params.get('suggestion')
  const blank = emptyRule(type, project)
  const change = suggestion ? suggestionChange(suggestion, blank) : undefined
  return <RuleFormView key={suggestion ?? 'new'} initial={change?.working ?? blank} inEffect={null} change={change} back={`/rules/${scope}/${type}`} />
}

/**
 * A rule (`/rules/:scope/:tab/:name`) beside its legislator. With an open change, the form shows
 * the legislator's copy and marks what differs from the version in effect. TEMPORARY: rules and
 * changes come from `useSampleRules` and `sampleRuleChange`, or `suggestionChange` with
 * `?suggestion=`.
 */
export function EditRulePage() {
  const { scope, tab, name } = useParams()
  const [params] = useSearchParams()
  const { status } = useStatus()
  const rules = useSampleRules()
  if (!status) return null

  const back = `/rules/${scope}/${tab}`
  const rule = rules.find((r) => r.type === tab && r.name === name && (r.project !== null) === (scope === 'project'))
  if (!rule) return <Navigate to={isRuleScope(scope) ? back : '/rules'} replace />

  const inEffect = ruleToForm(rule)
  // An accepted suggestion arrives already started, with its case and the legislator's first turn
  const suggestion = params.get('suggestion')
  const change = (suggestion && suggestionChange(suggestion, inEffect)) || sampleRuleChange(rule)
  return <RuleFormView key={`${scope}/${tab}/${name}/${suggestion ?? ''}`} initial={change?.working ?? inEffect} inEffect={inEffect} change={change} back={back} />
}

type RuleFormViewProps = {
  initial: RuleForm
  /** The version in effect, which changes are marked against; `null` for a new rule. */
  inEffect: RuleForm | null
  /** The open change, if the rule has one. */
  change?: RuleChange
  back: string
}

/**
 * The rule page: the form (two thirds) beside the legislator (one third). Save accepts the change
 * and Cancel discards it; both return to `?from=` when you came from elsewhere (a task's Dialogue,
 * the review log), and to the rule's tab otherwise. TEMPORARY: Save doesn't write anything yet.
 */
function RuleFormView({ initial, inEffect, change, back }: RuleFormViewProps) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const headerBump = useHeaderBumpCtx(true)
  // FormWrapper resets whenever `initial` changes identity, so seed it once (edit views are keyed per rule)
  const [seed] = useState<RuleForm>(() => initial)
  const exit = params.get('from') ?? back
  const suggestion = params.get('suggestion')

  const save = (form: RuleForm) => {
    // TEMPORARY: nothing writes rules yet. Saving is Accept: commit, move complete, cherry-pick onto every endeavor
    console.info('Accept rule change', formToRule(form))
    if (suggestion) sampleSuggestions.set(suggestion, 'done')
    navigate(exit)
  }
  // Discarding an accepted suggestion's change puts it back in the review log, to accept or dismiss again
  const discard = () => {
    if (suggestion) sampleSuggestions.set(suggestion, 'open')
  }

  return (
    <Frame format="cornered-end" className={headerBump}>
      <FormWrapper<RuleForm> initial={seed} onSubmit={save} className="flex flex-col gap-4 h-full min-h-0">
        <RuleEditor
          inEffect={inEffect}
          change={change}
          exit={exit}
          onDiscard={discard}
          backLabel={params.has('from') ? 'Back' : `${ruleTabs.find((t) => t.tab === initial.type)?.label} rules`}
        />
      </FormWrapper>
    </Frame>
  )
}

/** Which fields differ from the version in effect, and which the legislator just changed (they flash). */
const ChangeMarks = createContext<{ changed: Set<RuleField>; flashing: Set<RuleField> }>({ changed: new Set(), flashing: new Set() })

type RuleEditorProps = { inEffect: RuleForm | null; change?: RuleChange; exit: string; onDiscard: () => void; backLabel: string }

/** Everything inside the form, so the legislator's turns can read and write it. */
function RuleEditor({ inEffect, change, exit, onDiscard, backLabel }: RuleEditorProps) {
  const navigate = useNavigate()
  const { form, setFormField } = useFormFull<RuleForm>()
  const isNew = inEffect === null

  const [turns, setTurns] = useState<LegislatorTurn[]>(change?.turns ?? [])
  const [working, setWorking] = useState(false)
  const [triedAfterLastEdit, setTriedAfterLastEdit] = useState(!change?.untried)
  const [failsOnCurrent, setFailsOnCurrent] = useState(change?.failsOnCurrent)
  const [flashing, setFlashing] = useState<Set<RuleField>>(new Set())

  // The form as the legislator last saw it: your edits since are what it's told about next
  const seen = useRef<RuleForm>(form)
  const current = useRef(form)
  current.current = form

  const changed = new Set(inEffect ? changedFields(inEffect, form) : [])
  const youEdited = changedFields(seen.current, form)
  const untried = isTriable(form) && changed.size > 0 && (!triedAfterLastEdit || youEdited.some((f) => TRIED_FIELDS.includes(f)))

  // TEMPORARY: a scripted legislator. The real one writes to its branch, and code pushes each write to the page
  const [trying, setTrying] = useState<{ command: string; startedAt: number } | null>(null)
  const [failure, setFailure] = useState(change?.failed)
  const timer = useRef<number | undefined>(undefined)

  /** Its turn ends: its edits land on the form, and its reply (or what a stop means) in the conversation. */
  const finish = (text: string, stoppedAfter?: number) => {
    setTrying(null)
    const before = current.current
    const { edits, reply, tried } = stoppedAfter
      ? {
          edits: {},
          reply: `Stopped by you after ${Math.round(stoppedAfter)}s, so I don’t know yet whether it passes. A check that slow would hold up every submit; I can narrow it to the changed files, or you can tell me it’s fine as it is.`,
          tried: false,
        }
      : sampleLegislator(before, text)
    const after = { ...before, ...edits }
    for (const [field, value] of Object.entries(edits)) setFormField(field as keyof RuleForm, value as never)
    const turnChanged = changedFields(before, after)
    seen.current = after
    setTurns((all) => [...all, { kind: 'legislator', text: reply, changed: turnChanged }])
    setTriedAfterLastEdit(tried || !turnChanged.some((f) => TRIED_FIELDS.includes(f)) ? tried || triedAfterLastEdit : false)
    if (tried) setFailsOnCurrent(undefined)
    setFlashing(new Set(turnChanged))
    window.setTimeout(() => setFlashing(new Set()), 1500)
    setWorking(false)
  }

  /** A turn: for a triable rule it tries the command (long enough here to Stop it), then replies. */
  const run = (text: string) => {
    setWorking(true)
    setFailure(undefined)
    timer.current = window.setTimeout(() => {
      const form = current.current
      if (!isTriable(form)) return finish(text)
      setTrying({ command: form.steps.map((step) => step.text).join(' && ') || 'its check', startedAt: Date.now() })
      timer.current = window.setTimeout(() => finish(text), 10_000)
    }, 800)
  }

  const send = (text: string) => {
    if (working) return
    setTurns((all) => [...all, { kind: 'you', text, youEdited }])
    run(text)
  }

  /** Stop on a running try_rule: code kills it and tells the legislator how long it ran. */
  const stopTry = () => {
    if (!trying) return
    window.clearTimeout(timer.current)
    finish('', (Date.now() - trying.startedAt) / 1000)
  }

  /** Retry after a failed run: the legislator comes back to carry on with your last message. */
  const retry = () => run([...turns].reverse().find((turn) => turn.kind === 'you')?.text ?? '')

  return (
    <ChangeMarks.Provider value={{ changed, flashing }}>
      <div className="flex flex-col gap-1">
        <Link to={exit} onClick={onDiscard} className="flex flex-row items-center gap-1 text-sm text-text-muted hover:text-text w-fit">
          <ChevronLeft className="h-4 w-4" />
          {backLabel}
        </Link>
        <RuleHeading fallback={isNew ? 'New rule' : (inEffect?.name ?? '')} />
      </div>

      {/* The form and its Save bar in two thirds (clear of the notification tray), the legislator in the last third */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4 overflow-y-auto lg:overflow-visible">
        <div className="lg:flex-[2] min-w-0 flex flex-col gap-3 lg:min-h-0">
          {/* Left padding holds the change marks, which sit out to the left of each field */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pl-[14px] lg:pr-2">
            <fieldset disabled={working} className="flex flex-col gap-6 min-w-0 border-0 p-0 m-0 disabled:opacity-80">
              {inEffect && changed.size > 0 && <ChangesSummary inEffect={inEffect} form={form} changed={[...changed]} />}
              <div className="flex flex-row gap-4">
                {isNew && (
                  <Marked field="type" className="flex flex-1 min-w-0">
                    <SelectField<RuleForm> fieldName="type" label="Rule type" options={TYPE_OPTIONS} className="p-2" />
                  </Marked>
                )}
                <Marked field="name" className="flex flex-[4] min-w-0">
                  <FormField<RuleForm> fieldName="name" label="Name" className="p-2" placeholder="color-tokens" validation={(value) => required(value) ?? ruleName(value)} />
                </Marked>
              </div>
              <Marked field="description">
                <FormField<RuleForm>
                  fieldName="description"
                  label="Description"
                  className="p-2"
                  info="When the rule applies. Agents read this to decide whether a rule is relevant."
                  validation={required}
                />
              </Marked>
              <Marked field="project">
                <ProjectFields />
              </Marked>
              <Marked field="kind">
                <KindToggle />
              </Marked>
              <KindFields />
            </fieldset>
          </div>
          <div className="flex flex-col lg:flex-row lg:items-end gap-3 border-t border-trim pt-3">
            <div className="flex-1 flex flex-col gap-2 min-w-0">
              {untried && <Alert>Untried since its last change. Ask the legislator to try it before you save.</Alert>}
              {failsOnCurrent && (
                <Alert>The check fails on the current code: {failsOnCurrent}. Saving doesn’t wait on that; tasks touching those files will have to fix them.</Alert>
              )}
            </div>
            <div className="flex flex-row justify-end gap-2 shrink-0">
              <Button
                onClick={() => {
                  onDiscard()
                  navigate(exit)
                }}
              >
                Cancel
              </Button>
              <Button type="submit" scheme="primary" disabled={working}>
                {isNew ? 'Create rule' : 'Save'}
              </Button>
            </div>
          </div>
        </div>
        <div className="lg:flex-1 min-w-0 min-h-[24rem] lg:min-h-0">
          <LegislatorChat turns={turns} working={working} trying={trying} failure={failure} onStopTry={stopTry} onRetry={retry} isNew={isNew} onSend={send} />
        </div>
      </div>
    </ChangeMarks.Provider>
  )
}

/**
 * A field's change mark: a bar down its left side while it differs from the version in effect,
 * and a brief flash when the legislator has just changed it.
 */
function Marked({ field, className, children }: { field: RuleField; className?: string; children: ReactNode }) {
  const { changed, flashing } = useContext(ChangeMarks)
  return (
    <div
      className={`border-l-2 pl-3 -ml-[14px] rounded-r-md transition-colors duration-700 ${changed.has(field) ? 'border-warning' : 'border-transparent'} ${
        flashing.has(field) ? 'bg-warning/15' : 'bg-transparent'
      } ${className ?? ''}`}
      title={changed.has(field) ? 'Changed from the version in effect' : undefined}
    >
      {children}
    </div>
  )
}

/** What this change does, field by field: before (the version in effect) and after, collapsed. */
function ChangesSummary({ inEffect, form, changed }: { inEffect: RuleForm; form: RuleForm; changed: RuleField[] }) {
  return (
    <Disclosure title={<span>Changed from the version in effect: {changed.map((f) => RULE_FIELDS[f]).join(', ')}</span>}>
      <div className="flex flex-col gap-3">
        {changed.map((field) => (
          <div key={field} className="flex flex-col gap-1">
            <span className="text-xs font-medium text-text-muted">{RULE_FIELDS[field]}</span>
            <pre className="whitespace-pre-wrap break-words rounded-md bg-error/10 px-2 py-1 text-xs font-mono">{fieldText(inEffect, field) || '(empty)'}</pre>
            <pre className="whitespace-pre-wrap break-words rounded-md bg-success/10 px-2 py-1 text-xs font-mono">{fieldText(form, field) || '(empty)'}</pre>
          </div>
        ))}
      </div>
    </Disclosure>
  )
}

/** The page heading: the Name field as you type it, or `fallback` while it's blank. */
function RuleHeading({ fallback }: { fallback: string }) {
  const { form } = useFormFull<RuleForm>()
  return <h1 className="text-2xl font-semibold truncate">{form.name.trim() || fallback}</h1>
}

/** The Project rule checkbox, and the project picker while it's checked; unchecked is a global rule. */
function ProjectFields() {
  const { form } = useFormFull<RuleForm>()
  const { status } = useStatus()
  const options = (status?.projects ?? []).map((p) => ({ label: p.name, value: p.dir }))
  return (
    <div className="flex flex-col gap-3">
      <CheckboxField<RuleForm>
        fieldName="projectRule"
        label="Project rule"
        info="Lives in the project's b-aide/rules/. Unchecked, it's a global rule in ~/.b-aide/rules/, for every project."
      />
      {form.projectRule && (
        <SelectField<RuleForm>
          fieldName="project"
          label="Project"
          options={options}
          placeholder={options.length ? 'Choose a project' : 'No projects yet'}
          className="p-2"
          validation={required}
        />
      )}
    </div>
  )
}

const KINDS: { kind: RuleKind; label: string; hint: string; icon: typeof Bot }[] = [
  { kind: 'mechanical', label: 'Mechanical', hint: 'Steps code runs', icon: Terminal },
  { kind: 'agentic', label: 'Agentic', hint: 'An agent reads or judges', icon: Bot },
]

/** Mechanical or agentic, as a two-way segmented toggle bound to `kind`. */
function KindToggle() {
  const { form, setFormField } = useFormFull<RuleForm>()
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium text-text">Kind</span>
      <div role="radiogroup" aria-label="Kind" className="grid grid-cols-2 p-1 gap-1 rounded-lg border border-trim bg-background">
        {KINDS.map(({ kind, label, hint, icon: Icon }) => {
          const selected = form.kind === kind
          return (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setFormField('kind', kind)}
              className={`flex flex-row items-center gap-2 px-3 py-2 rounded-md text-left cursor-pointer ${
                selected ? 'bg-primary text-background dark:text-text' : 'text-text-muted hover:bg-hover-1'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="flex flex-col min-w-0">
                <span className="text-sm font-medium">{label}</span>
                <span className="text-xs opacity-80 truncate">{hint}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** An agentic rule's model, effort and instructions, or a mechanical rule's steps. */
function KindFields() {
  const { form } = useFormFull<RuleForm>()
  if (form.kind === 'mechanical')
    return (
      <>
        <Marked field="steps" className="flex flex-col gap-1">
          <span className="text-sm font-medium text-text">Steps</span>
          <FormArray<RuleForm['steps'][number]> fieldName="steps" createItem={emptyStep} itemHeader={(i) => `Step ${i + 1}`} addLabel="Add step">
            <StepFields type={form.type} />
          </FormArray>
        </Marked>
        <FilesFields />
      </>
    )

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-4">
        <Marked field="model" className="flex-1">
          <SelectField<RuleForm> fieldName="model" label="Model" options={MODEL_OPTIONS} className="p-2" />
        </Marked>
        <Marked field="effort" className="flex-1">
          <SelectField<RuleForm> fieldName="effort" label="Effort" options={EFFORT_OPTIONS} className="p-2" />
        </Marked>
      </div>
      <Marked field="instructions">
        <FormField<RuleForm>
          fieldName="instructions"
          type="textarea"
          label="Instructions"
          info="Injected into the agent’s instructions as written."
          placeholder="When an endeavor has UI, settle the layout at phone width…"
          className="p-2 min-h-48"
          validation={required}
        />
      </Marked>
      <FilesFields />
    </>
  )
}

/**
 * The rule folder's other files, such as a check's script. The legislator writes them
 * (`write_rule_file`); you can edit what's there. Nothing shows for a rule without any.
 */
function FilesFields() {
  const { form } = useFormFull<RuleForm>()
  if (form.files.length === 0) return null
  return (
    <Marked field="files" className="flex flex-col gap-2">
      <span className="text-sm font-medium text-text">Files</span>
      {form.files.map((file, i) => (
        <Disclosure key={file.path} title={<span className="font-mono">{file.path}</span>}>
          <FormField<RuleForm> fieldName={`files.${i}.content`} type="textarea" label="" className="p-2 min-h-64 font-mono text-xs" />
        </Disclosure>
      ))}
    </Marked>
  )
}

/**
 * One step: a command to run, or (Publish only) a pause that waits for you to confirm. A step
 * already set to confirm keeps the option, so switching type away from Publish doesn't hide it.
 */
function StepFields({ type }: { type: RuleTab }) {
  const path = useArrayFieldPath()
  const { getFormField } = useFormFull<Record<string, unknown>>()
  const stepType = getFormField(path('type')) as RuleStepType
  const options = type === 'publish' || stepType === 'confirm' ? [STEP_TYPE_OPTIONS.run, STEP_TYPE_OPTIONS.confirm] : [STEP_TYPE_OPTIONS.run]
  const run = stepType === 'run'

  return (
    <div className="flex flex-col sm:flex-row gap-3">
      <div className="sm:w-48 sm:flex-none">
        <SelectField fieldName={path('type')} label="Type" options={options} className="p-2" />
      </div>
      <FormField
        fieldName={path('text')}
        label={run ? 'Command' : 'Message'}
        info={run ? 'Run with sh -c from the worktree; exit 0 passes, anything else fails.' : 'Shown until you press Continue.'}
        placeholder={run ? 'pnpm tsc -b' : 'Get the PR approved and merged.'}
        className={`p-2 ${run ? 'font-mono text-sm' : ''}`}
        validation={required}
      />
    </div>
  )
}
