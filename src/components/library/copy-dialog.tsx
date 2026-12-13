import { Bot, Library, ListOrdered, Pipette } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui'
import type { CopyChoice, CopyChoices, CopyDiff, CopyDirection, CopyPlan, CopyResult, CopyRow } from '../../../shared/api-types'
import { lineDiff } from '../../../shared/line-diff'
import { api } from '../../lib/api'

/** What a copy is asked for: which way, from which project, and the pipe or pipeline pressed on. */
export type CopyTarget = { direction: CopyDirection; project: string; kind: 'pipeline' | 'pipe'; id: string }

const kindIcon = { pipeline: ListOrdered, pipe: Pipette, rule: Bot }

/**
 * The copy dialog (planning/pipeline-build.md, chunk 12, decided 2026-12-13): the pressed item's
 * two-sided diff, then one row per thing the copy carries, and for each ID the other side
 * already uses a choice: use its own, replace it (naming what else uses it), or copy in under a
 * new ID. A copy of the same thing is preset to use its own; a different thing must be chosen.
 * Nothing is written until Copy. With `quiet`, a copy needing no choice goes ahead unasked.
 */
export function CopyDialog({ target, onClose, onDone, quiet = false }: { target: CopyTarget | null; onClose: () => void; onDone: (result: CopyResult) => void; quiet?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [plan, setPlan] = useState<CopyPlan | null>(null)
  const [choices, setChoices] = useState<CopyChoices>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const apply = async (t: CopyTarget, picked: CopyChoices) => {
    setBusy(true)
    setError(null)
    try {
      const result = await api.copy(t.direction, t.project, t.kind, t.id, picked)
      dialog.current?.close()
      onDone(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      if (!dialog.current?.open) dialog.current?.showModal()
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!target) return
    let live = true
    setPlan(null)
    setError(null)
    setChoices({})
    // Opened at once: a plan naming what uses a pipe reads every running endeavor, which takes a while
    if (!quiet) dialog.current?.showModal()
    api
      .copyPlan(target.direction, target.project, target.kind, target.id)
      .then((next) => {
        if (!live) return
        setPlan(next)
        const preset: CopyChoices = Object.fromEntries(next.rows.filter((r) => r.preset).map((r) => [r.key, { choice: r.preset!, rename: r.suggested }]))
        setChoices(preset)
        const undecided = next.rows.some((r) => r.choices.length && !r.preset)
        if (quiet && !undecided) void apply(target, preset)
        else if (!dialog.current?.open) dialog.current?.showModal()
      })
      .catch((err: unknown) => {
        if (!live) return
        setError(err instanceof Error ? err.message : String(err))
        if (!dialog.current?.open) dialog.current?.showModal()
      })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  const close = () => {
    dialog.current?.close()
  }
  const toLibrary = target?.direction === 'to-library'
  const there = toLibrary ? 'your library' : (plan?.projectLabel ?? 'the project')
  const title = !plan || !target ? 'Copying…' : toLibrary ? `Save ${plan.name} to your library` : plan.rows.find((r) => r.primary)?.state === 'new' ? `Add ${plan.name} to ${plan.projectLabel}` : `Update ${plan.name} from your library`
  const undecided = plan?.rows.filter((r) => r.choices.length && !choices[r.key]) ?? []

  return (
    <dialog ref={dialog} onClose={onClose} className="m-auto w-[min(56rem,calc(100vw-2rem))] max-h-[calc(100vh-4rem)] rounded-xl border border-trim bg-surface p-0 text-text backdrop:bg-black/40">
      <div className="flex max-h-[calc(100vh-4rem)] flex-col gap-4 p-5">
        <h2 className="flex flex-row items-center gap-2 text-lg font-semibold">
          <Library className="h-5 w-5 text-text-muted" />
          {title}
        </h2>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
          {!plan && !error && <p className="text-sm text-text-muted">Comparing both sides…</p>}
          {plan && (
            <>
              <div className="flex flex-col gap-3 lg:flex-row">
                {plan.diffs.map((d) => (
                  <DiffBlock key={d.title} diff={d} />
                ))}
              </div>
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-text-muted">What it carries into {there}</h3>
                <ul className="flex flex-col divide-y divide-trim rounded-lg border border-trim">
                  {plan.rows.map((row) => (
                    <RowView key={row.key} row={row} there={there} toLibrary={toLibrary} value={choices[row.key]} onChange={(v) => setChoices((c) => ({ ...c, [row.key]: v }))} />
                  ))}
                </ul>
                <p className="text-xs text-text-muted">
                  {toLibrary
                    ? 'One commit in your library; the project’s copies then remember the library version they match (one more commit on complete).'
                    : 'One commit on the project’s complete branch. Each pipe and pipeline copied remembers the library version it came from.'}
                </p>
              </section>
            </>
          )}
        </div>
        {error && <p className="whitespace-pre-wrap text-sm text-error">{error}</p>}
        <div className="flex flex-row items-center justify-end gap-2">
          {undecided.length > 0 && <span className="mr-auto text-xs text-warning">Choose for {undecided.map((r) => r.name).join(', ')}.</span>}
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button scheme="primary" disabled={!plan || busy || undecided.length > 0} onClick={() => target && void apply(target, choices)}>
            {busy ? 'Copying…' : toLibrary ? 'Save to my library' : 'Copy'}
          </Button>
        </div>
      </div>
    </dialog>
  )
}

const stateText = (row: CopyRow, there: string) =>
  row.state === 'new' ? `New to ${there}: copied in.` : row.state === 'same' ? `${there[0]!.toUpperCase()}${there.slice(1)} has the same: nothing to copy.` : row.state === 'linked' ? `${there[0]!.toUpperCase()}${there.slice(1)} has another version of it.` : `${there[0]!.toUpperCase()}${there.slice(1)} has a different ${row.kind} called ${row.id}.`

function RowView({ row, there, toLibrary, value, onChange }: { row: CopyRow; there: string; toLibrary: boolean; value: CopyChoices[string] | undefined; onChange: (v: { choice: CopyChoice; rename?: string }) => void }) {
  const Icon = kindIcon[row.kind]
  const label: Record<CopyChoice, string> = { keep: toLibrary ? 'Keep your library’s' : `Use ${there}’s`, replace: row.primary && row.state === 'linked' ? (toLibrary ? 'Update your library’s' : 'Update it') : 'Replace it', rename: 'Copy in as' }
  return (
    <li className="flex flex-col gap-1.5 p-3">
      <div className="flex flex-row items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-text-muted" />
        <span className="font-medium">{row.name}</span>
        <span className="text-xs text-text-muted">
          {row.kind} · <code>{row.id}</code>
        </span>
        <span className={`ml-auto text-xs ${row.choices.length && !value ? 'text-warning' : 'text-text-muted'}`}>{stateText(row, there)}</span>
      </div>
      {row.choices.length > 0 && (
        <div className="flex flex-row flex-wrap items-center gap-x-4 gap-y-1 pl-6 text-sm" role="radiogroup" aria-label={`What to do with ${row.name}`}>
          {row.choices.map((c) => (
            <label key={c} className="flex flex-row items-center gap-1.5">
              <input type="radio" name={row.key} checked={value?.choice === c} onChange={() => onChange({ choice: c, rename: value?.rename ?? row.suggested })} />
              {label[c]}
              {c === 'rename' && (
                <input
                  value={value?.rename ?? row.suggested}
                  onChange={(e) => onChange({ choice: 'rename', rename: e.target.value })}
                  onFocus={() => value?.choice !== 'rename' && onChange({ choice: 'rename', rename: value?.rename ?? row.suggested })}
                  className="w-36 rounded-md border border-trim bg-background px-2 py-0.5 font-mono text-xs"
                  aria-label={`New ID for ${row.name}`}
                />
              )}
            </label>
          ))}
        </div>
      )}
      {value?.choice === 'replace' && row.usedBy.length > 0 && <p className="pl-6 text-xs text-warning">Replacing it changes it for {row.usedBy.join(', ')}.</p>}
    </li>
  )
}

/** One side's change, as lines added and removed; unchanged runs longer than six lines folded. */
function DiffBlock({ diff }: { diff: CopyDiff }) {
  const lines = lineDiff(diff.before, diff.after)
  const changed = lines.some((l) => l.op !== ' ')
  const shown: ({ op: ' ' | '+' | '-'; text: string } | { fold: number })[] = []
  for (let i = 0; i < lines.length; ) {
    if (lines[i]!.op !== ' ') {
      shown.push(lines[i++]!)
      continue
    }
    let j = i
    while (j < lines.length && lines[j]!.op === ' ') j++
    const run = lines.slice(i, j)
    // Two lines of context beside each change, the rest folded
    const head = i === 0 ? 0 : 2
    const tail = j === lines.length ? 0 : 2
    if (run.length > head + tail + 2) shown.push(...run.slice(0, head), { fold: run.length - head - tail }, ...run.slice(run.length - tail))
    else shown.push(...run)
    i = j
  }
  return (
    <figure className="flex min-w-0 flex-1 flex-col gap-1">
      <figcaption className="text-sm font-medium">{diff.title}</figcaption>
      {!changed ? (
        <p className="rounded-lg border border-trim p-3 text-sm text-text-muted">No change.</p>
      ) : (
        <pre className="max-h-72 overflow-auto rounded-lg border border-trim bg-background p-2 text-xs leading-5">
          {shown.map((l, i) =>
            'fold' in l ? (
              <div key={i} className="text-text-muted">
                ⋯ {l.fold} unchanged line{l.fold === 1 ? '' : 's'}
              </div>
            ) : (
              <div key={i} className={l.op === '+' ? 'bg-success/15 text-success' : l.op === '-' ? 'bg-error/15 text-error' : 'text-text-muted'}>
                {l.op} {l.text}
              </div>
            ),
          )}
        </pre>
      )}
    </figure>
  )
}
