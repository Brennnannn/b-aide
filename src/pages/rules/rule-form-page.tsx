import { Bot, ChevronLeft, Terminal, Trash2, Undo2 } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Alert, Button, Disclosure, FormArray, FormField, FormWrapper, Frame, SelectField, matchesPattern, required, useArrayFieldPath, useFormFull, useHeaderBumpCtx } from '@ui'
import type { RulePage } from '../../../shared/api-types'
import { changedFields, fieldText, RULE_FIELDS, type RuleDraft, type RuleField, type RuleKind } from '../../../shared/rule-draft'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'
import { endeavorPath } from '../../lib/endeavor-path'
import { useStatus } from '../../lib/status-context'
import { LegislatorChat } from './legislator-chat'
import { draftToForm, emptyForm, emptyStep, formToDraft, STEP_TYPE_OPTIONS, type RuleForm } from './rule'
import { useRulesWhere, type RulesWhere } from './rules-nav'

/** How the server names your library among the places a rule is on (chunk 12). */
const LIBRARY_LABEL = 'your library'

/** A rule's name is its folder name, so it's kebab-case. */
const ruleName = matchesPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase letters, numbers and dashes, like color-tokens')

/** A rule's page, or a new rule's (`…/new`, `?change=` once its change is open). */
export function RuleFormPage() {
  const where = useRulesWhere()
  const { name } = useParams()
  const [params] = useSearchParams()
  if (where === undefined) return null
  if (where === null) return <Navigate to="/rules" replace />
  const change = params.get('change')
  return <RuleLoader key={`${where.scope}|${name ?? ''}|${change ?? ''}`} where={where} name={name ?? null} change={change} />
}

/** The rule page from the API, refetched whenever the scope's rules change (the legislator's writes included). */
function useRulePage(scope: string, name: string | null, change: string | null) {
  const [page, setPage] = useState<RulePage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api
      .rule(scope, name, change)
      .then((next) => {
        setPage(next)
        setError(null)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [scope, name, change])
  useEffect(load, [load])
  useAppEvents((event) => {
    if (event.type === 'rules' && event.scope === scope) load()
  })
  return { page, error }
}

function RuleLoader({ where, name, change }: { where: RulesWhere; name: string | null; change: string | null }) {
  const { page, error } = useRulePage(where.scope, name, change)
  if (error && !page) return <div className="p-4 text-text-muted">{error}</div>
  if (!page) return null
  if (name && !page.inEffect && !page.change) return <Navigate to={where.base} replace />
  if (change && !page.change) return <Navigate to={where.base} replace />
  return <RuleView where={where} name={name} page={page} />
}

/**
 * The rule page (planning/pipeline-build.md, chunk 9): the form in two thirds, the legislator in
 * the last. **Both edit:** the form shows the change's draft (the files in the legislator's
 * worktree); your edits go with your next message or your Save, and the legislator's land on
 * the form when its turn ends, while the form is locked. Fields that differ from the version in
 * effect are marked. Save commits the change on `complete`; Cancel throws it away. Both go back
 * where you came from: the card of an escalation or suggestion, or the rules list.
 */
function RuleView({ where, name, page }: { where: RulesWhere; name: string | null; page: RulePage }) {
  const headerBump = useHeaderBumpCtx(true)
  const change = page.change
  const draft = change?.draft ?? page.inEffect
  const legislatorTurns = change?.turns.length ?? 0
  // The form is seeded from the draft; it's seeded again after every turn, and live while the legislator works (it's locked then)
  const seedKey = change?.working ? `w:${JSON.stringify(change.draft)}` : `i:${change?.id ?? ''}:${legislatorTurns}:${change?.deleting ?? ''}`
  return (
    <Frame format="cornered-end" className={headerBump}>
      <FormWrapper<RuleForm> key={seedKey} initial={draft ? draftToForm(draft) : emptyForm()} onSubmit={() => undefined} className="flex flex-col gap-4 h-full min-h-0">
        <RuleEditor where={where} name={name} page={page} />
      </FormWrapper>
    </Frame>
  )
}

/** Which fields differ from the version in effect. */
const ChangeMarks = createContext<Set<RuleField>>(new Set())

function RuleEditor({ where, name, page }: { where: RulesWhere; name: string | null; page: RulePage }) {
  const navigate = useNavigate()
  const { status } = useStatus()
  const { form } = useFormFull<RuleForm>()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const change = page.change
  const inEffect = page.inEffect
  const rule = change?.rule ?? name
  const working = Boolean(change?.working)
  const draft = formToDraft(form)
  const changed = new Set(inEffect ? changedFields(inEffect, draft) : [])

  // Where Save and Cancel go back to: the card that started it, or the list
  const from = change?.from
  const fromProject = from ? status?.projects.find((p) => p.dir === from.project) : undefined
  const back = from && fromProject ? endeavorPath(fromProject, from.node) : where.base
  const backLabel = from ? `Back to ${from.label}` : where.scope === 'user' ? where.label : `${where.label} rules`

  const act = async (label: string, run: () => Promise<unknown>) => {
    setBusy(label)
    setError(null)
    try {
      await run()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setBusy(null)
    }
  }

  const send = (text: string) =>
    void act('send', async () => {
      const { id } = await api.ruleMessage(where.scope, { ...(change ? { id: change.id } : {}), rule, form: draft, text })
      if (!change && !rule) navigate(`${where.base}/new?change=${id}`, { replace: true })
    })

  const save = () =>
    void act('save', async () => {
      await api.saveRule(where.scope, { ...(change ? { id: change.id } : {}), rule, form: draft })
      navigate(from ? back : change?.deleting ? where.base : `${where.base}/${encodeURIComponent(draft.name)}`)
    })

  const cancel = () =>
    void act('cancel', async () => {
      if (change) await api.cancelRule(where.scope, change.id)
      navigate(from ? back : rule ? `${where.base}/${encodeURIComponent(rule)}` : where.base)
    })

  const toggleDelete = (deleting: boolean) =>
    void act('delete', async () => {
      if (rule) await api.deleteRule(where.scope, { ...(change ? { id: change.id } : {}), rule, deleting })
    })

  const errors = (change?.problems ?? []).filter((p) => p.level === 'error')
  const notes = (change?.problems ?? []).filter((p) => p.level === 'warning')
  const dirty = inEffect ? changed.size > 0 : true

  return (
    <ChangeMarks.Provider value={changed}>
      <div className="flex flex-col gap-1">
        <Link to={back} className="flex flex-row items-center gap-1 text-sm text-text-muted hover:text-text w-fit">
          <ChevronLeft className="h-4 w-4" />
          {backLabel}
        </Link>
        <div className="flex flex-row items-center gap-3">
          <h1 className="text-2xl font-semibold truncate">{form.name.trim() || rule || 'New rule'}</h1>
          {rule && !change?.deleting && (
            <Button
              onClick={() => window.confirm(`Delete ${rule}? Save deletes it${page.pipes.length ? ` and takes it out of ${page.pipes.map((p) => p.pipeName).join(', ')}` : ''}.`) && toggleDelete(true)}
              disabled={working || Boolean(busy)}
              className="ml-auto gap-1.5"
            >
              <Trash2 className="h-4 w-4" />
              Delete rule
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4 overflow-y-auto lg:overflow-visible">
        <div className="lg:flex-[2] min-w-0 flex flex-col gap-3 lg:min-h-0">
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pl-[14px] lg:pr-2">
            {change?.deleting ? (
              <div className="flex flex-col gap-3">
                <Alert>
                  Save deletes {rule}
                  {change.rewrites.length ? ` and takes it out of ${change.rewrites.join(', ')}` : ''}.
                </Alert>
                <Button onClick={() => toggleDelete(false)} className="w-fit gap-1.5" disabled={working}>
                  <Undo2 className="h-4 w-4" />
                  Keep it
                </Button>
              </div>
            ) : (
              <fieldset disabled={working} className="flex flex-col gap-6 min-w-0 border-0 p-0 m-0 disabled:opacity-80">
                <Pipes page={page} scope={where.scope} project={where.label} />
                {inEffect && changed.size > 0 && <ChangesSummary inEffect={inEffect} draft={draft} changed={[...changed]} />}
                <Marked field="name">
                  <FormField<RuleForm> fieldName="name" label="Name" className="p-2" placeholder="color-tokens" validation={(value) => required(value) ?? ruleName(value)} />
                </Marked>
                <Marked field="description">
                  <FormField<RuleForm> fieldName="description" label="Description" className="p-2" info="What the rule is for. You and the agents read it." validation={required} />
                </Marked>
                <Marked field="kind">
                  <KindToggle />
                </Marked>
                <KindFields />
              </fieldset>
            )}
          </div>
          <div className="flex flex-col lg:flex-row lg:items-end gap-3 border-t border-trim pt-3">
            <div className="flex-1 flex flex-col gap-2 min-w-0">
              {!change?.deleting && errors.length > 0 && (
                <Alert>
                  {errors.length === 1 ? errors[0]!.message : <ul className="list-disc pl-4">{errors.map((p) => <li key={p.message}>{p.message}</li>)}</ul>}
                </Alert>
              )}
              {!change?.deleting && notes.length > 0 && (
                <ul className="text-xs text-text-muted list-disc pl-4">
                  {notes.map((p) => (
                    <li key={p.message}>{p.message}</li>
                  ))}
                </ul>
              )}
              {!change?.deleting && change && change.rewrites.length > 0 && <p className="text-xs text-text-muted">Save renames it in {change.rewrites.join(', ')}.</p>}
              {error && <p className="text-sm text-error whitespace-pre-wrap">{error}</p>}
            </div>
            <div className="flex flex-row justify-end gap-2 shrink-0">
              {(change || dirty) && (
                <Button onClick={cancel} disabled={Boolean(busy)}>
                  Cancel
                </Button>
              )}
              <Button scheme="primary" onClick={save} disabled={working || Boolean(busy) || (!change && !dirty) || (!change?.deleting && !form.name.trim())}>
                {busy === 'save' ? 'Saving…' : change?.deleting ? 'Save: delete it' : inEffect ? 'Save' : 'Create rule'}
              </Button>
            </div>
          </div>
        </div>
        <div className="lg:flex-1 min-w-0 min-h-[24rem] lg:min-h-0">
          <LegislatorChat
            turns={change?.turns ?? []}
            working={working || busy === 'send'}
            failure={change?.failure}
            onStop={() => change && void act('stop', () => api.stopRule(where.scope, change.id))}
            onRetry={() => change && void act('retry', () => api.retryRule(where.scope, change.id))}
            isNew={!inEffect}
            onSend={send}
          />
        </div>
      </div>
    </ChangeMarks.Provider>
  )
}

/** Where the rule is attached: read here; attaching is on each pipe's page (pipeline.md, Where rules live). */
function Pipes({ page, scope, project }: { page: RulePage; scope: string; project: string }) {
  if (!page.inEffect) return null
  return (
    <p className="text-sm text-text-muted">
      {page.pipes.length ? (
        <>
          On{' '}
          {page.pipes.map((p, i) => (
            <span key={`${p.project ?? ''}/${p.pipe}`}>
              {i > 0 && ', '}
              <Link className="underline hover:text-text" to={p.project === LIBRARY_LABEL ? `/pipes/user/${encodeURIComponent(p.pipe)}` : `/pipes/project/${encodeURIComponent(p.project ?? project)}/${encodeURIComponent(p.pipe)}`}>
                {p.project ? `${p.project} › ${p.pipeName}` : p.pipeName}
              </Link>
            </span>
          ))}
          .
        </>
      ) : scope === 'user'
          ? 'Unattached: on no pipe of any project.'
          : 'Unattached: no pipe lists it.'}{' '}
      Rules are attached on each pipe’s page.
    </p>
  )
}

/** A field's change mark: a bar down its left side while it differs from the version in effect. */
function Marked({ field, className, children }: { field: RuleField; className?: string; children: ReactNode }) {
  const changed = useContext(ChangeMarks)
  return (
    <div className={`border-l-2 pl-3 -ml-[14px] rounded-r-md ${changed.has(field) ? 'border-warning' : 'border-transparent'} ${className ?? ''}`} title={changed.has(field) ? 'Changed from the version in effect' : undefined}>
      {children}
    </div>
  )
}

/** What this change does, field by field: before (the version in effect) and after, collapsed. */
function ChangesSummary({ inEffect, draft, changed }: { inEffect: RuleDraft; draft: RuleDraft; changed: RuleField[] }) {
  return (
    <Disclosure title={<span>Changed from the version in effect: {changed.map((f) => RULE_FIELDS[f]).join(', ')}</span>}>
      <div className="flex flex-col gap-3">
        {changed.map((field) => (
          <div key={field} className="flex flex-col gap-1">
            <span className="text-xs font-medium text-text-muted">{RULE_FIELDS[field]}</span>
            <pre className="whitespace-pre-wrap break-words rounded-md bg-error/10 px-2 py-1 text-xs font-mono">{fieldText(inEffect, field) || '(empty)'}</pre>
            <pre className="whitespace-pre-wrap break-words rounded-md bg-success/10 px-2 py-1 text-xs font-mono">{fieldText(draft, field) || '(empty)'}</pre>
          </div>
        ))}
      </div>
    </Disclosure>
  )
}

const KINDS: { kind: RuleKind; label: string; hint: string; icon: typeof Bot }[] = [
  { kind: 'agentic', label: 'Agentic', hint: 'Text the pipe’s agent reads', icon: Bot },
  { kind: 'mechanical', label: 'Mechanical', hint: 'Steps code runs at the pipe’s exit', icon: Terminal },
]

/** Agentic or mechanical, as a two-way segmented toggle bound to `kind`. */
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
              className={`flex flex-row items-center gap-2 px-3 py-2 rounded-md text-left cursor-pointer ${selected ? 'bg-primary text-background dark:text-text' : 'text-text-muted hover:bg-hover-1'}`}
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

/** An agentic rule's instructions and tools, or a mechanical rule's steps and paths; then the folder's files. */
function KindFields() {
  const { form } = useFormFull<RuleForm>()
  if (form.kind === 'mechanical')
    return (
      <>
        <Marked field="steps" className="flex flex-col gap-1">
          <span className="text-sm font-medium text-text">Steps</span>
          <FormArray<RuleForm['steps'][number]> fieldName="steps" createItem={emptyStep} itemHeader={(i) => `Step ${i + 1}`} addLabel="Add step">
            <StepFields />
          </FormArray>
        </Marked>
        <Marked field="paths">
          <FormField<RuleForm>
            fieldName="paths"
            type="textarea"
            label="Paths"
            info="Globs, one per line, relative to the project. The rule runs only when the pipe’s change touches a match; with none, it always runs."
            placeholder={'src/**/*.tsx\nsrc/**/*.css'}
            className="p-2 min-h-20 font-mono text-sm"
          />
        </Marked>
        <FilesFields />
      </>
    )
  return (
    <>
      <Marked field="body">
        <FormField<RuleForm>
          fieldName="body"
          type="textarea"
          label="Instructions"
          info="Injected into the instructions of the agent of every pipe that lists it, as written."
          placeholder="When an endeavor has UI, settle the layout at phone width…"
          className="p-2 min-h-48"
          validation={required}
        />
      </Marked>
      <Marked field="tools">
        <FormField<RuleForm> fieldName="tools" label="Tools" info="MCP servers it needs, comma-separated. Optional." className="p-2" />
      </Marked>
      <FilesFields />
    </>
  )
}

/** The rule folder's other files, such as a check's script. The legislator writes them; you can edit what's there. */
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

/** One step: a command to run, or a pause that waits for your Continue. */
function StepFields() {
  const path = useArrayFieldPath()
  const { getFormField } = useFormFull<Record<string, unknown>>()
  const run = getFormField(path('type')) !== 'confirm'
  return (
    <div className="flex flex-col sm:flex-row gap-3">
      <div className="sm:w-48 sm:flex-none">
        <SelectField fieldName={path('type')} label="Type" options={STEP_TYPE_OPTIONS} className="p-2" />
      </div>
      <FormField
        fieldName={path('text')}
        label={run ? 'Command' : 'Message'}
        info={run ? 'Run with sh -c from the worktree’s root; exit 0 passes, anything else fails.' : 'Shown until you press Continue or Abort.'}
        placeholder={run ? 'pnpm tsc -b' : 'Get the PR approved and merged.'}
        className={`p-2 ${run ? 'font-mono text-sm' : ''}`}
        validation={required}
      />
    </div>
  )
}
