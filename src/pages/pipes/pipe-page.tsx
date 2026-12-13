import { Bot, ChevronLeft, Terminal, Trash2, Wrench } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Alert, Button, Frame, useHeaderBumpCtx } from '@ui'
import type { PipeDeletion, PipePage as PipePageData, TickableRule } from '../../../shared/api-types'
import { BUILT_IN_TOOLS, SIGN_OFF } from '../../../shared/pipeline'
import { changedPipeFields, emptyPipeDraft, PIPE_FIELDS, pipeIdOf, type PipeDraft, type PipeField } from '../../../shared/pipe-draft'
import { PROVIDER_EFFORTS, PROVIDER_MODELS, type ProviderId } from '../../../shared/settings'
import { PipeIcon } from '../../components/pipe-icon'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'
import { endeavorPath } from '../../lib/endeavor-path'
import { useSettings } from '../../lib/settings-context'
import { useStatus } from '../../lib/status-context'
import { LegislatorChat, type ChatAgent } from '../rules/legislator-chat'
import { LibraryBar } from '../../components/library/library-bar'
import { LookFields } from './icon-picker'
import { usePipesWhere, type PipesWhere } from './pipes-nav'

const PLUMBER: ChatAgent = {
  name: 'Plumber',
  icon: Wrench,
  fields: PIPE_FIELDS,
  emptyNew: 'Describe the pipe you want: what it does with what it receives. The plumber drafts it on the left, and you can edit it there too.',
  emptyExisting: 'Tell the plumber what to change, or edit the pipe yourself. Nothing runs until you send a message; it reads your edits when it does.',
  placeholderNew: 'Describe the pipe',
  placeholder: 'Message the plumber',
  workingText: 'Working on the pipe…',
}

/** A pipe's page, or a new pipe's (`…/new`, `?change=` once its change is open). */
export function PipePage() {
  const where = usePipesWhere()
  const { id } = useParams()
  const [params] = useSearchParams()
  if (where === undefined) return null
  if (where === null) return <Navigate to="/pipes" replace />
  const change = params.get('change')
  return <PipeLoader key={`${where.project}|${id ?? ''}|${change ?? ''}`} where={where} id={id ?? null} change={change} />
}

function usePipePage(project: string, id: string | null, change: string | null) {
  const [page, setPage] = useState<PipePageData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api
      .pipe(project, id, change)
      .then((next) => (setPage(next), setError(null)))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [project, id, change])
  useEffect(load, [load])
  useAppEvents((event) => {
    if ((event.type === 'pipes' || event.type === 'project') && event.project === project) load()
    // A copy into or out of your library changes the link line
    if (event.type === 'library') load()
  })
  return { page, error }
}

function PipeLoader({ where, id, change }: { where: PipesWhere; id: string | null; change: string | null }) {
  const { page, error } = usePipePage(where.project, id, change)
  if (error && !page) return <div className="p-4 text-text-muted">{error}</div>
  if (!page) return null
  if (id && !page.inEffect && !page.change) return <Navigate to={where.base} replace />
  if (change && !page.change) return <Navigate to={where.base} replace />
  const draft = page.change?.draft ?? page.inEffect ?? emptyPipeDraft()
  // The form is seeded from the draft again after every plumber turn, and live while it works (it's locked then)
  const seedKey = page.change?.working ? `w:${JSON.stringify(draft)}` : `i:${page.change?.id ?? ''}:${page.change?.turns.length ?? 0}`
  return <PipeEditor key={seedKey} where={where} id={id ?? page.change?.pipe ?? null} page={page} seed={draft} />
}

/**
 * A pipe's page (planning/pipeline-build.md, chunk 11): the form in two thirds, the plumber in the
 * last, as the rule page has the legislator. **Both edit:** the form shows the change's draft;
 * your edits go with your next message or your Save. Save commits on `complete` (and writes your
 * own ticks to attachments.json); Cancel throws the change away. Sign-off's page has its rules,
 * model, effort, turns and looks, and no plumber.
 */
function PipeEditor({ where, id, page, seed }: { where: PipesWhere; id: string | null; page: PipePageData; seed: PipeDraft }) {
  const headerBump = useHeaderBumpCtx(true)
  const navigate = useNavigate()
  const { status } = useStatus()
  const [form, setForm] = useState<PipeDraft>(seed)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const [deletion, setDeletion] = useState<PipeDeletion | null>(null)
  const change = page.change
  const working = Boolean(change?.working)
  const inEffect = page.inEffect
  const isNew = !id
  const signOff = id === SIGN_OFF
  const set = <K extends keyof PipeDraft>(key: K, value: PipeDraft[K]) => setForm((f) => ({ ...f, [key]: value }))
  const changed = new Set<PipeField>(inEffect ? changedPipeFields(inEffect, form) : [])
  const dirty = isNew || changed.size > 0 || (signOff && !page.hasFile && changed.size > 0)

  const from = change?.from
  const fromProject = from ? status?.projects.find((p) => p.dir === from.project) : undefined
  const back = from && fromProject ? endeavorPath(fromProject, from.node) : where.base
  const backLabel = from ? `Back to ${from.label}` : `${where.label} pipes`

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
      const opened = await api.pipeMessage(where.project, { ...(change ? { id: change.id } : {}), pipe: id, form, text })
      if (!change && isNew) navigate(`${where.base}/new?change=${opened.id}`, { replace: true })
    })
  const save = () =>
    void act('save', async () => {
      const saved = await api.savePipe(where.project, { ...(change ? { id: change.id } : {}), pipe: id, form })
      navigate(from ? back : `${where.base}/${encodeURIComponent(saved.pipe)}`)
    })
  const cancel = () =>
    void act('cancel', async () => {
      if (change) await api.cancelPipe(where.project, change.id)
      if (from) navigate(back)
      else if (isNew) navigate(where.base)
      else setForm(inEffect ?? seed)
    })
  const remove = () =>
    void act('delete', async () => {
      await api.deletePipe(where.project, id!)
      deleteDialog.current?.close()
      navigate(where.base)
    })

  const errors = (change?.problems ?? page.problems).filter((p) => p.level === 'error')
  const notes = (change?.problems ?? page.problems).filter((p) => p.level === 'warning')
  const title = signOff ? 'Sign-off' : form.name.trim() || inEffect?.name || 'New pipe'
  const blocked = deletion?.refusedBy ?? { pipelines: [], roots: [] }
  // Read fresh each time the dialog opens: whether a running root still lists the pipe changes as runs go
  const openDelete = () => {
    setDeletion(null)
    setError(null)
    deleteDialog.current?.showModal()
    api.pipeDeletion(where.project, id!).then(setDeletion).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const formPane = (
    <fieldset disabled={working} className="flex flex-col gap-6 min-w-0 border-0 p-0 m-0 disabled:opacity-80">
      <Where page={page} id={id} isNew={isNew} />
      {id && !isNew && (page.hasFile || !signOff) && <LibraryBar kind="pipe" id={id} project={where.library ? (status?.projects[0]?.dir ?? '') : where.project} library={where.library} link={page.link} disabled={dirty || Boolean(change)} />}
      {!signOff && (
        <Marked on={changed.has('name')}>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Name</span>
            <input className={inputClass} value={form.name} placeholder="Build" onChange={(e) => set('name', e.target.value)} />
            <span className="text-xs text-text-muted">
              ID: <code>{id ?? (pipeIdOf(form.name) || '…')}</code>
              {isNew ? ', made from the name and fixed once it’s saved. Rules and pipelines name it by its ID.' : ', fixed: rename freely.'}
            </span>
          </label>
        </Marked>
      )}
      {!signOff && (
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">Kind</span>
          {isNew ? (
            <KindToggle kind={form.kind === 'mechanical' ? 'mechanical' : 'agent'} onChange={(kind) => setForm((f) => ({ ...emptyPipeDraft(kind), name: f.name, color: f.color, icon: f.icon, rules: f.rules, mine: f.mine }))} />
          ) : (
            <span className="flex flex-row items-center gap-2 text-sm text-text-muted">
              {form.kind === 'mechanical' ? <Terminal className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
              {form.kind === 'mechanical' ? 'Mechanical: its work is its rules’ steps, in name order.' : 'Agent: an agent with a base prompt.'} The kind is fixed once a pipe is saved.
            </span>
          )}
        </div>
      )}
      <Marked on={changed.has('color') || changed.has('icon')}>
        <LookFields color={form.color} icon={form.icon} kind={form.kind} onColor={(c) => set('color', c)} onIcon={(svg) => set('icon', svg)} disabled={working} />
      </Marked>
      {form.kind === 'agent' && (
        <Marked on={changed.has('prompt')}>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Base prompt</span>
            <span className="text-xs text-text-muted">Its job, in your words: what it does with what it receives, what a good result is, when to offer and when to throw a concern back. B-aide’s own text and its agentic rules come with it.</span>
            <textarea className={`${inputClass} min-h-64 font-mono text-sm`} value={form.prompt} onChange={(e) => set('prompt', e.target.value)} />
          </label>
        </Marked>
      )}
      {form.kind === 'agent' && (
        <Marked on={changed.has('tools')}>
          <fieldset className="flex flex-col gap-1 border-0 p-0 m-0">
            <legend className="text-sm font-medium">Built-in tools</legend>
            <div className="flex flex-row flex-wrap gap-x-4 gap-y-1">
              {BUILT_IN_TOOLS.map((tool) => (
                <label key={tool} className="flex flex-row items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={form.tools.includes(tool)} onChange={(e) => set('tools', e.target.checked ? [...form.tools, tool] : form.tools.filter((t) => t !== tool))} />
                  {tool}
                </label>
              ))}
            </div>
          </fieldset>
        </Marked>
      )}
      {form.kind !== 'mechanical' && <ModelFields form={form} set={set} changed={changed} />}
      <Marked on={changed.has('rules')}>
        {where.library ? (
          <RuleTicks title="Rules" hint="Your rules it lists, committed in your library with Save. Copying the pipe into a project copies them in too." rules={page.projectRules} ticked={form.rules} onChange={(rules) => set('rules', rules)} link={(name) => `/rules/user/${encodeURIComponent(name)}`} empty="You have no rules of your own yet: make them on the Rules tab, under User." />
        ) : (
          <RuleTicks title="Project rules" hint="Listed in the pipe’s rules:, committed with Save. Everyone on the project runs them." rules={page.projectRules} ticked={form.rules} onChange={(rules) => set('rules', rules)} link={(name) => `/rules/project/${encodeURIComponent(where.label)}/${encodeURIComponent(name)}`} empty="The project has no rules yet." />
        )}
      </Marked>
      {!where.library && (
        <Marked on={changed.has('mine')}>
          <RuleTicks title="Yours" hint="Your own rules, kept in your library (attachments.json), written at Save. They run only on your runs." rules={page.yourRules} ticked={form.mine} onChange={(mine) => set('mine', mine)} link={(name) => `/rules/user/${encodeURIComponent(name)}`} empty="You have no rules of your own yet." />
        </Marked>
      )}
    </fieldset>
  )

  return (
    <Frame format="cornered-end" className={`gap-4 ${headerBump}`}>
      <div className="flex flex-col gap-1">
        <Link to={back} className="flex flex-row items-center gap-1 text-sm text-text-muted hover:text-text w-fit">
          <ChevronLeft className="h-4 w-4" />
          {backLabel}
        </Link>
        <div className="flex flex-row items-center gap-3">
          <PipeIcon icon={form.icon} color={form.color || null} kind={form.kind} className="h-6 w-6" />
          <h1 className="text-2xl font-semibold truncate">{title}</h1>
          {id && !signOff && (
            <Button onClick={openDelete} disabled={working || Boolean(busy)} className="ml-auto gap-1.5">
              <Trash2 className="h-4 w-4" />
              Delete pipe
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4 overflow-y-auto lg:overflow-visible">
        <div className={`${signOff ? 'lg:flex-1' : 'lg:flex-[2]'} min-w-0 flex flex-col gap-3 lg:min-h-0`}>
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pl-[14px] lg:pr-2">{formPane}</div>
          <div className="flex flex-col lg:flex-row lg:items-end gap-3 border-t border-trim pt-3">
            <div className="flex-1 flex flex-col gap-2 min-w-0">
              {errors.length > 0 && <Alert>{errors.length === 1 ? errors[0]!.message : <ul className="list-disc pl-4">{errors.map((p) => <li key={p.message}>{p.message}</li>)}</ul>}</Alert>}
              {notes.length > 0 && (
                <ul className="text-xs text-text-muted list-disc pl-4">
                  {notes.map((p) => (
                    <li key={p.message}>{p.message}</li>
                  ))}
                </ul>
              )}
              {error && <p className="text-sm text-error whitespace-pre-wrap">{error}</p>}
            </div>
            <div className="flex flex-row justify-end gap-2 shrink-0">
              {(change || (dirty && !isNew)) && (
                <Button onClick={cancel} disabled={Boolean(busy)}>
                  Cancel
                </Button>
              )}
              <Button scheme="primary" onClick={save} disabled={working || Boolean(busy) || (!change && !dirty) || (!signOff && !form.name.trim())}>
                {busy === 'save' ? 'Saving…' : isNew ? 'Create pipe' : 'Save'}
              </Button>
            </div>
          </div>
        </div>
        {!signOff && (
          <div className="lg:flex-1 min-w-0 min-h-[24rem] lg:min-h-0">
            <LegislatorChat
              agent={PLUMBER}
              turns={change?.turns ?? []}
              working={working || busy === 'send'}
              failure={change?.failure}
              onStop={() => change && void act('stop', () => api.stopPipe(where.project, change.id))}
              onRetry={() => change && void act('retry', () => api.retryPipe(where.project, change.id))}
              isNew={isNew}
              onSend={send}
            />
          </div>
        )}
      </div>

      <dialog ref={deleteDialog} className="m-auto max-w-md rounded-xl border border-trim bg-surface p-5 text-text backdrop:bg-black/40">
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Delete {title}?</h2>
          {!deletion ? (
            <p className="text-sm text-text-muted">{error ?? 'Checking what uses it…'}</p>
          ) : blocked.pipelines.length || blocked.roots.length ? (
            <>
              <p className="text-sm">It can’t be deleted while it’s in use:</p>
              <ul className="list-disc pl-5 text-sm">
                {blocked.pipelines.length > 0 && (
                  <li>
                    {blocked.pipelines.join(', ')} {blocked.pipelines.length === 1 ? 'lists' : 'list'} it. Take it off the row on the{' '}
                    <Link className="underline" to={where.library ? '/pipelines/user' : `/pipelines/project/${encodeURIComponent(where.label)}`}>
                      Pipelines tab
                    </Link>{' '}
                    first.
                  </li>
                )}
                {blocked.roots.map((root) => (
                  <li key={root.id}>
                    {fromProjectLink(status?.projects.find((p) => p.dir === where.project), root.id, root.title)} is still running with it.
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p className="text-sm">Its folder goes in one commit on complete. No rule is deleted.</p>
              {deletion.unattached.length > 0 && <p className="text-sm">Left unattached (no other pipe lists them): {deletion.unattached.join(', ')}.</p>}
              {deletion.mine.length > 0 && <p className="text-sm">Your own rules on it come off: {deletion.mine.join(', ')}.</p>}
            </>
          )}
          {error && busy === null && <p className="text-sm text-error whitespace-pre-wrap">{error}</p>}
          <div className="flex flex-row justify-end gap-2">
            <Button onClick={() => deleteDialog.current?.close()}>{blocked.pipelines.length || blocked.roots.length ? 'Close' : 'Keep it'}</Button>
            {deletion && !blocked.pipelines.length && !blocked.roots.length && (
              <Button scheme="primary" onClick={remove} disabled={Boolean(busy)}>
                {busy === 'delete' ? 'Deleting…' : 'Delete pipe'}
              </Button>
            )}
          </div>
        </div>
      </dialog>
    </Frame>
  )
}

const fromProjectLink = (project: { name: string; dir: string } | undefined, id: string, title: string) =>
  project ? (
    <Link className="underline" to={endeavorPath(project as Parameters<typeof endeavorPath>[0], id)}>
      {title}
    </Link>
  ) : (
    title
  )

const inputClass = 'w-full px-3 py-2 border border-trim rounded-lg focus:outline-none focus:ring-1 focus:ring-primary bg-background text-text'

/** A field's change mark: a bar down its left side while it differs from the version in effect. */
function Marked({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <div className={`border-l-2 pl-3 -ml-[14px] rounded-r-md ${on ? 'border-warning' : 'border-transparent'}`} title={on ? 'Changed from the version in effect' : undefined}>
      {children}
    </div>
  )
}

/** The pipelines that list it, each a link to its page. */
function Where({ page, id, isNew }: { page: PipePageData; id: string | null; isNew: boolean }) {
  if (isNew) return <p className="text-sm text-text-muted">Once it’s saved, add it to a pipeline on the Pipelines tab.</p>
  if (id === SIGN_OFF) return <p className="text-sm text-text-muted">Sign-off is built in: every pipeline has it, and its prompt is B-aide’s.{page.hasFile ? '' : ' It runs on B-aide’s defaults until you save its settings here.'}</p>
  return <p className="text-sm text-text-muted">{page.pipelines.length ? `In ${page.pipelines.join(', ')}.` : 'Unused: no pipeline lists it.'}</p>
}

function KindToggle({ kind, onChange }: { kind: 'agent' | 'mechanical'; onChange: (k: 'agent' | 'mechanical') => void }) {
  const kinds = [
    { kind: 'agent' as const, label: 'Agent', hint: 'An agent with a base prompt', icon: Bot },
    { kind: 'mechanical' as const, label: 'Mechanical', hint: 'Its rules’ steps, run by code', icon: Terminal },
  ]
  return (
    <div role="radiogroup" aria-label="Kind" className="grid grid-cols-2 p-1 gap-1 rounded-lg border border-trim bg-background">
      {kinds.map(({ kind: k, label, hint, icon: Icon }) => (
        <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => onChange(k)} className={`flex flex-row items-center gap-2 px-3 py-2 rounded-md text-left cursor-pointer ${kind === k ? 'bg-primary text-background dark:text-text' : 'text-text-muted hover:bg-hover-1'}`}>
          <Icon className="h-4 w-4 shrink-0" />
          <span className="flex flex-col min-w-0">
            <span className="text-sm font-medium">{label}</span>
            <span className="text-xs opacity-80 truncate">{hint}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

/** Model (the connected ones, as Settings lists them), effort for its provider, and the turn limit. */
function ModelFields({ form, set, changed }: { form: PipeDraft; set: <K extends keyof PipeDraft>(key: K, value: PipeDraft[K]) => void; changed: Set<PipeField> }) {
  const { settings } = useSettings()
  const connections = ['anthropic.subscription', ...settings.connections.map((c) => c.id)]
  const options = connections.flatMap((c) => (PROVIDER_MODELS[c.split('.')[0] as ProviderId] ?? []).map((m) => ({ value: `${c}/${m.id}`, label: `${m.label} · ${c.endsWith('apiKey') ? 'API key' : 'subscription'}` })))
  if (!options.some((o) => o.value === form.model)) options.unshift({ value: form.model, label: `${form.model} (not connected)` })
  const efforts = PROVIDER_EFFORTS[form.model.split('.')[0] as ProviderId] ?? []
  const turn = (part: 'base' | 'perNode' | 'cap', label: string) => (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <input type="number" min={part === 'cap' ? 1 : 0} className={inputClass} value={form.maxTurns[part]} onChange={(e) => set('maxTurns', { ...form.maxTurns, [part]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
    </label>
  )
  return (
    <>
      <Marked on={changed.has('model') || changed.has('effort')}>
        <div className="flex flex-col sm:flex-row gap-3">
          <label className="sm:flex-[2] flex flex-col gap-1">
            <span className="text-sm font-medium">Model</span>
            <select className={inputClass} value={form.model} onChange={(e) => set('model', e.target.value)}>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="sm:flex-1 flex flex-col gap-1">
            <span className="text-sm font-medium">Effort</span>
            <select className={inputClass} value={form.effort} onChange={(e) => set('effort', e.target.value)}>
              {!efforts.some((e) => e.id === form.effort) && <option value={form.effort}>{form.effort}</option>}
              {efforts.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Marked>
      <Marked on={changed.has('maxTurns')}>
        <div className="flex flex-col gap-1">
          <div className="grid grid-cols-3 gap-3">
            {turn('base', 'Base turns')}
            {turn('perNode', 'Turns per node')}
            {turn('cap', 'Turn cap')}
          </div>
          <span className="text-xs text-text-muted">Each run gets base + per node × the nodes in its unit, up to the cap.</span>
        </div>
      </Marked>
    </>
  )
}

/** A list of rules to tick, each linking to its page. */
function RuleTicks({ title, hint, rules, ticked, onChange, link, empty }: { title: string; hint: string; rules: TickableRule[]; ticked: string[]; onChange: (names: string[]) => void; link: (name: string) => string; empty: string }) {
  const missing = ticked.filter((name) => !rules.some((r) => r.name === name))
  return (
    <fieldset className="flex flex-col gap-1.5 border-0 p-0 m-0">
      <legend className="text-sm font-medium">{title}</legend>
      <span className="text-xs text-text-muted">{hint}</span>
      {rules.length === 0 && missing.length === 0 && <span className="text-sm text-text-muted">{empty}</span>}
      {rules.map((rule) => (
        <label key={rule.name} className="flex flex-row items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={ticked.includes(rule.name)} onChange={(e) => onChange(e.target.checked ? [...ticked, rule.name] : ticked.filter((n) => n !== rule.name))} />
          {rule.kind === 'mechanical' ? <Terminal className="h-4 w-4 mt-0.5 shrink-0 text-text-muted" /> : <Bot className="h-4 w-4 mt-0.5 shrink-0 text-text-muted" />}
          <span className="flex flex-col min-w-0">
            <Link to={link(rule.name)} className="font-medium hover:underline w-fit">
              {rule.name}
            </Link>
            <span className="text-xs text-text-muted line-clamp-2">{rule.description}</span>
          </span>
        </label>
      ))}
      {missing.map((name) => (
        <label key={name} className="flex flex-row items-center gap-2 text-sm text-error">
          <input type="checkbox" checked onChange={() => onChange(ticked.filter((n) => n !== name))} />
          {name} (no such rule: untick it)
        </label>
      ))}
    </fieldset>
  )
}
