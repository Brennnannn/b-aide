import { GripVertical, Star, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useBlocker, useMatch, useNavigate } from 'react-router-dom'
import { LibraryBar } from '../../components/library/library-bar'
import { usePipelinesWhere, type PipelinesWhere } from './pipelines-nav'
import { Button, Frame, useHeaderBumpCtx } from '@ui'
import type { PipelinesView } from '../../../shared/api-types'
import { APPLIES_TO, checkPipeline, checkProject, SIGN_OFF, signOffDefault, type AppliesTo, type Approves, type Pipe, type Pipeline, type PipelineStep, type Problem, type Starts } from '../../../shared/pipeline'
import type { PipelineSnapshot } from '../../../shared/node-state'
import { STUB_TREE, whatIf, whatIfCases } from '../../../shared/what-if'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'
import { useStatus } from '../../lib/status-context'

/**
 * The Pipelines tab (planning/conceptual/pipeline.md, The Pipeline tab; planning/pipeline-build.md,
 * chunk 10): a project's pipelines, one page each. A pipeline is a row of pipes it references,
 * Sign-off among them: drag to order (native drag events), the three settings as dropdowns, add
 * a pipe that exists, take one off. The draft lives here until Save, which the server checks
 * again and commits on `complete`. What happens if walks the draft on a stub tree.
 */

const fieldClass = 'min-w-0 rounded-md border border-trim bg-background px-2 py-1 text-sm text-text focus:border-primary focus:outline-none'
const pipelinesBase = (project: string) => `/pipelines/project/${encodeURIComponent(project)}`

/** `/pipelines`: the first project's. */
export function PipelinesIndex() {
  const { status } = useStatus()
  if (!status) return null
  const first = status.projects[0]
  return first ? <Navigate to={pipelinesBase(first.name)} replace /> : <p className="p-6 text-text-muted">No project yet.</p>
}

/** `/pipelines/project/:project[/:id]` or `/pipelines/user[/:id]` (your library): without an ID, the default pipeline's page. */
export function PipelinesPage() {
  const where = usePipelinesWhere()
  const project = useMatch('/pipelines/project/:project/*')
  const user = useMatch('/pipelines/user/*')
  const id = (project ?? user)?.params['*'] || null
  if (where === undefined) return null
  if (where === null) return <Navigate to="/pipelines" replace />
  return <ProjectPipelines key={where.dir} where={where} id={id} />
}

function usePipelines(where: PipelinesWhere) {
  const dir = where.dir
  const [view, setView] = useState<PipelinesView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api
      .pipelines(dir)
      .then((next) => {
        setView(next)
        setError(null)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [dir])
  useEffect(load, [load])
  useAppEvents((event) => {
    if (event.type === 'project' && event.project === dir) load()
    // A copy into or out of your library changes the link line
    if (event.type === 'library') load()
  })
  return { view, error, load }
}

function ProjectPipelines({ where, id }: { where: PipelinesWhere; id: string | null }) {
  const headerBump = useHeaderBumpCtx(true)
  const { view, error, load } = usePipelines(where)
  const dir = where.dir
  const base = where.base
  // What the last Save, Make default or Delete did: kept here, since the editor starts again on the new version
  const [notice, setNotice] = useState<string | null>(null)
  if (error) return <p className="p-6 text-error">{error}</p>
  if (!view) return null
  const pipeline = id ? view.pipelines.find((p) => p.id === id) : (view.pipelines.find((p) => p.default) ?? view.pipelines[0])
  if (!id && pipeline) return <Navigate to={`${base}/${encodeURIComponent(pipeline.id)}`} replace />
  if (id && !pipeline) return <Navigate to={base} replace />

  return (
    <Frame format="cornered-end" className={`gap-4 ${headerBump}`}>
      <div className="flex flex-row flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold truncate">{view.label}</h1>
        <nav className="flex flex-row flex-wrap gap-1.5" aria-label="Pipelines">
          {view.pipelines.map((p) => (
            <Link
              key={p.id}
              to={`${base}/${encodeURIComponent(p.id)}`}
              className={`flex flex-row items-center gap-1 rounded-full border px-3 py-1 text-sm ${p.id === pipeline?.id ? 'border-primary bg-primary/10' : 'border-trim hover:bg-hover-1'}`}
            >
              {p.default && <Star className="h-3 w-3" aria-label="Default" />}
              {p.name}
            </Link>
          ))}
        </nav>
      </div>
      {notice && <p className="text-sm text-success">{notice}</p>}
      {view.problems.map((p, i) => (
        <p key={i} className="text-sm text-error">
          {p.message}
        </p>
      ))}
      {pipeline ? (
        <PipelineEditor key={`${pipeline.id} ${pipeline.base}`} dir={dir} where={where} view={view} pipeline={pipeline} base={base} reload={load} onNotice={setNotice} />
      ) : where.library ? (
        <p className="text-text-muted">Your library has no pipeline yet. Make one with New pipeline, or open one of a project’s and press Save to my library.</p>
      ) : (
        <p className="text-text-muted">{view.label} has no pipeline yet, so it can’t start an endeavor. Make one with New pipeline, or pick one of your library’s when you start a new endeavor.</p>
      )}
    </Frame>
  )
}

type Saved = PipelinesView['pipelines'][number]

const sameSteps = (a: PipelineStep[], b: PipelineStep[]) => JSON.stringify(a) === JSON.stringify(b)

function PipelineEditor({ dir, where, view, pipeline, base, reload, onNotice }: { dir: string; where: PipelinesWhere; view: PipelinesView; pipeline: Saved; base: string; reload: () => void; onNotice: (text: string | null) => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState(pipeline.name)
  const [steps, setSteps] = useState<PipelineStep[]>(pipeline.pipes)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const dirty = name !== pipeline.name || !sameSteps(steps, pipeline.pipes)
  const pipeOf = useCallback((id: string) => view.pipes.find((p) => p.id === id), [view.pipes])
  const label = useCallback((id: string) => pipeOf(id)?.name ?? (id === SIGN_OFF ? 'Sign-off' : id), [pipeOf])
  const kindOf = useCallback((id: string) => pipeOf(id)?.kind, [pipeOf])

  // Chunk 1's checks, live on the draft; the server runs them again at Save
  const problems = useMemo(() => {
    const draft: Pipeline = { id: pipeline.id, name, default: pipeline.default, pipes: steps, copiedFrom: pipeline.copiedFrom ?? null }
    // The checks only ask whether a pipe exists
    const pipes = new Map(view.pipes.map((p) => [p.id, (p.id === SIGN_OFF ? signOffDefault() : { id: p.id }) as Pipe]))
    return [...checkPipeline(draft, pipes), ...checkProject(view.pipelines.map((p) => (p.id === draft.id ? draft : p)))]
  }, [name, steps, pipeline, view])
  const errors = problems.filter((p) => p.level === 'error')
  const warnings = problems.filter((p) => p.level === 'warning')
  const names = (p: Problem) => (id: string) => p.message.includes(`\`${id}\``)

  // Leaving with unsaved edits asks first
  // A pipeline just deleted has nothing left to save
  const leaving = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (window.confirm(`Leave ${pipeline.name} without saving your changes?`)) blocker.proceed()
    else blocker.reset()
  }, [blocker, pipeline.name])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const act = async (what: string, run: () => Promise<{ commit: string }>, done: (commit: string) => string, after?: () => void) => {
    setBusy(what)
    setMessage(null)
    onNotice(null)
    try {
      const { commit } = await run()
      onNotice(done(commit))
      after?.()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }
  const save = () => act('save', () => api.savePipeline(dir, { id: pipeline.id, base: pipeline.base, name: name.trim(), pipes: steps }), (c) => `Saved as ${c.slice(0, 7)} on ${view.completeBranch}.`)
  const makeDefault = () => act('default', () => api.makeDefaultPipeline(dir, pipeline.id, pipeline.base), (c) => `${pipeline.name} is the default (${c.slice(0, 7)}).`)
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const remove = () => act('delete', () => api.deletePipeline(dir, pipeline.id, pipeline.base), () => `Deleted ${pipeline.name}.`, () => {
      leaving.current = true
      navigate(base, { replace: true })
    })

  // ---- The row: native drag events ----
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const move = (from: number, to: number) => {
    setSteps((s) => {
      const next = [...s]
      const [step] = next.splice(from, 1)
      next.splice(from < to ? to - 1 : to, 0, step!)
      return next
    })
  }
  const setStep = (i: number, change: Partial<PipelineStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...change } : x)))
  const addable = view.pipes.filter((p) => p.id !== SIGN_OFF && !steps.some((s) => s.pipe === p.id))
  const dropProps = (at: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (dragging === null) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      setOver(at)
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      if (dragging !== null) move(dragging, at)
      setDragging(null)
      setOver(null)
    },
  })

  return (
    <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-6">
      <div className="flex flex-row flex-wrap items-center gap-2">
        <label className="flex flex-row items-center gap-2 text-sm">
          <span className="text-text-muted">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={`${fieldClass} w-56`} />
        </label>
        <span className="text-xs text-text-muted">ID {pipeline.id}</span>
        {pipeline.default ? (
          <span className="flex flex-row items-center gap-1 text-xs text-text-muted">
            <Star className="h-3 w-3" /> Default: new endeavors start with it picked
          </span>
        ) : (
          <Button onClick={makeDefault} disabled={Boolean(busy) || dirty} title={dirty ? 'Save or discard your changes first' : undefined} className="text-sm">
            Make default
          </Button>
        )}
        <Button scheme="anti" onClick={() => deleteDialog.current?.showModal()} disabled={Boolean(busy)} className="ml-auto flex flex-row items-center gap-1.5 text-sm">
          <Trash2 className="h-3.5 w-3.5" /> Delete pipeline
        </Button>
      </div>

      <LibraryBar kind="pipeline" id={pipeline.id} project={dir} library={where.library} link={pipeline.link} disabled={dirty || Boolean(busy)} />

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-text-muted">Pipes, in order</h2>
        <ol className="flex flex-row flex-wrap items-stretch gap-2" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}>
          {steps.map((step, i) => {
            const pipe = pipeOf(step.pipe)
            const signOff = step.pipe === SIGN_OFF
            const flagged = errors.some((p) => names(p)(step.pipe))
            return (
              <li
                key={step.pipe}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', step.pipe)
                  setDragging(i)
                }}
                onDragEnd={() => {
                  setDragging(null)
                  setOver(null)
                }}
                {...dropProps(i)}
                className={`relative flex w-56 flex-col gap-1.5 rounded-lg border p-3 ${signOff ? 'bg-hover-1' : 'bg-background'} ${flagged ? 'border-error' : 'border-trim'} ${dragging === i ? 'opacity-40' : ''} ${over === i && dragging !== null && dragging !== i ? 'before:absolute before:-left-1.5 before:top-1 before:bottom-1 before:w-0.5 before:bg-primary' : ''}`}
              >
                <div className="flex flex-row items-center gap-1.5">
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-text-muted" aria-hidden />
                  <span className="text-xs text-text-muted">{i + 1}</span>
                  <Link to={`${where.pipesBase}/${encodeURIComponent(step.pipe)}`} draggable={false} className="font-medium truncate hover:underline" title={`Open ${label(step.pipe)}'s page`}>
                    {label(step.pipe)}
                  </Link>
                  {!signOff && (
                    <button type="button" onClick={() => setSteps((s) => s.filter((_, j) => j !== i))} className="ml-auto rounded p-0.5 text-text-muted hover:bg-hover-1 hover:text-text" title={`Take ${label(step.pipe)} off this pipeline (the pipe itself stays)`}>
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {signOff ? (
                  <p className="text-xs text-text-muted">Built in: root, starts automatically, approved by you. Merges into {view.completeBranch}.</p>
                ) : (
                  <>
                    <Setting label="Applies to" value={step.appliesTo} options={APPLIES_TO} onChange={(v) => setStep(i, { appliesTo: v as AppliesTo })} />
                    <Setting label="Starts" value={step.starts} options={['manually', 'automatically']} onChange={(v) => setStep(i, { starts: v as Starts })} />
                    <Setting label="Approves" value={step.approves} options={['you', 'automatically']} onChange={(v) => setStep(i, { approves: v as Approves })} />
                  </>
                )}
                {!pipe && !signOff && <p className="text-xs text-error">No pipe {step.pipe} on {view.completeBranch}.</p>}
                {pipe && pipe.problems.length > 0 && <p className="text-xs text-warning line-clamp-3">Can’t run yet: {pipe.problems[0]}</p>}
              </li>
            )
          })}
          <li {...dropProps(steps.length)} className={`flex w-40 flex-col justify-center gap-1 rounded-lg border border-dashed p-3 ${over === steps.length && dragging !== null ? 'border-primary' : 'border-trim'}`}>
            <label className="text-xs text-text-muted" htmlFor="add-pipe">
              Add a pipe
            </label>
            <select
              id="add-pipe"
              value=""
              disabled={!addable.length}
              onChange={(e) => e.target.value && setSteps((s) => withStep(s, { pipe: e.target.value, appliesTo: 'artifact', starts: 'manually', approves: 'you' }))}
              className={fieldClass}
            >
              <option value="">{addable.length ? 'Pick one' : 'Every pipe is on it'}</option>
              {addable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.kind})
                </option>
              ))}
            </select>
          </li>
        </ol>
        <p className="text-xs text-text-muted">Drag to reorder. Pipes are made on the{' '}
          <Link className="underline hover:text-text" to={where.pipesBase}>
            Pipes tab
          </Link>
          ; taking one off here leaves the pipe and its rules as they are.
        </p>
      </section>

      {(errors.length > 0 || warnings.length > 0) && (
        <ul className="flex flex-col gap-1 text-sm">
          {errors.map((p, i) => (
            <li key={`e${i}`} className="text-error">
              {p.message}
            </li>
          ))}
          {warnings.map((p, i) => (
            <li key={`w${i}`} className="text-warning">
              {p.message}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-row flex-wrap items-center gap-2">
        <Button scheme="primary" onClick={save} disabled={!dirty || Boolean(busy) || errors.length > 0 || !name.trim()} title={errors.length ? 'Fix the errors first' : undefined}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </Button>
        <Button
          onClick={() => {
            setName(pipeline.name)
            setSteps(pipeline.pipes)
            setMessage(null)
          }}
          disabled={!dirty || Boolean(busy)}
        >
          Discard changes
        </Button>
        {message && (
          <span className="flex flex-row items-center gap-2 text-sm text-error whitespace-pre-line">
            {message}
            {/changed on .* since you opened it/.test(message) && (
              <button type="button" onClick={reload} className="underline">
                Reload
              </button>
            )}
          </span>
        )}
      </div>

      <WhatHappensIf steps={steps} label={label} kindOf={kindOf} disabled={errors.length > 0} />

      <dialog ref={deleteDialog} className="m-auto w-[28rem] max-w-[90vw] rounded-lg border border-trim bg-background p-4 text-text backdrop:bg-black/40">
        <form method="dialog" className="flex flex-col gap-3" onSubmit={remove}>
          <p className="text-sm">
            <span className="font-medium">Delete {pipeline.name}?</span> Its file goes from {view.completeBranch} in one commit. Endeavors already started with it keep running it.
            {pipeline.default && view.pipelines.length > 1 && <> It’s the default, so {view.pipelines.find((p) => p.id !== pipeline.id)!.name} becomes the default.</>}
            {view.pipelines.length === 1 && <> It’s the project’s only pipeline: no new endeavor can start until another joins.</>}
          </p>
          <div className="flex flex-row justify-end gap-2 text-sm">
            <button type="button" onClick={() => deleteDialog.current?.close()} className="rounded-md px-3 py-1 text-text-muted hover:bg-hover-1">
              Cancel
            </button>
            <button type="submit" className="rounded-md bg-error px-3 py-1 text-white">
              Delete
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}

function Setting({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label className="flex flex-row items-center justify-between gap-2 text-xs">
      <span className="text-text-muted">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${fieldClass} w-32`}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  )
}

/** What happens if: pick a case, read the steps. It walks the draft, so an order can be tried before it's saved. */
function WhatHappensIf({ steps, label, kindOf, disabled }: { steps: PipelineStep[]; label: (id: string) => string; kindOf: (id: string) => Pipe['kind'] | undefined; disabled: boolean }) {
  const snapshot: PipelineSnapshot = useMemo(
    () => ({ id: 'draft', name: 'Draft', pipes: steps.map((s) => ({ id: s.pipe, name: label(s.pipe), appliesTo: s.appliesTo, starts: s.starts, approves: s.approves, ...(kindOf(s.pipe) ? { kind: kindOf(s.pipe)! } : {}) })) }),
    [steps, label, kindOf],
  )
  const cases = useMemo(() => whatIfCases(snapshot.pipes), [snapshot])
  const [key, setKey] = useState('approve')
  const picked = cases.find((c) => c.key === key) ?? cases[0]!
  const rows = useMemo(() => (disabled ? [] : whatIf(snapshot, picked.value)), [snapshot, picked, disabled])

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-text-muted">What happens if</h2>
      <div className="flex flex-row flex-wrap items-center gap-3">
        <select value={picked.key} onChange={(e) => setKey(e.target.value)} disabled={disabled} className={`${fieldClass} max-w-md`}>
          {cases.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <span className="text-xs text-text-muted">
          A practice run of this pipeline as edited, on a made-up tree: {STUB_TREE.find((n) => !n.parentId)!.title} with A and B, B split into B1 and B2. Nothing runs; each concern is taken to change its target’s work, and you press whatever a step waits for.
        </span>
      </div>
      {disabled ? (
        <p className="text-sm text-text-muted">Fix the errors above to see it.</p>
      ) : (
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-trim text-left text-xs uppercase tracking-wider text-text-muted">
              <th className="py-1.5 pr-3 font-medium">Step</th>
              <th className="py-1.5 pr-3 font-medium">Pipe</th>
              <th className="py-1.5 pr-3 font-medium">What happens</th>
              <th className="py-1.5 pr-3 font-medium">On</th>
              <th className="py-1.5 pr-3 font-medium">Stops counting</th>
              <th className="py-1.5 font-medium">Waits on you</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-trim/50 align-top">
                <td className="py-1.5 pr-3 text-text-muted">{i + 1}</td>
                <td className="py-1.5 pr-3 font-medium">{r.pipe}</td>
                <td className="py-1.5 pr-3">{r.does}</td>
                <td className="py-1.5 pr-3 text-text-muted">{r.nodes.length === STUB_TREE.length ? 'the whole tree' : r.nodes.join(', ')}</td>
                <td className="py-1.5 pr-3 text-warning">{r.stale.join('; ')}</td>
                <td className="py-1.5 text-error">{r.waits ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** A new step goes last, but before Sign-off when it's on: Sign-off comes after the pipes it signs off. */
function withStep(steps: PipelineStep[], step: PipelineStep): PipelineStep[] {
  const signOff = steps.findIndex((s) => s.pipe === SIGN_OFF)
  return signOff === -1 ? [...steps, step] : [...steps.slice(0, signOff), step, ...steps.slice(signOff)]
}
