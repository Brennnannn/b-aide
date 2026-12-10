import type { ReactNode } from 'react'
import { AlertTriangle, Ban, CheckCircle2, CircleDashed, CornerDownRight, FileText, Hand, Loader2, PackageCheck, Square, XCircle } from 'lucide-react'
import type { Carried, Procedure, ProcedureStep, ShippedOtherwise } from '../../../shared/api-types'
import { formatElapsed, useNow } from './run-states'

type ProcedureBodyProps = {
  procedure: Procedure
  /** Stop on the running step: it fails with its output so far, then Retry step, Skip step or Abort. */
  onStop: () => void
  /** Opens a step's whole output (kept while the procedure is open). */
  onOpenOutput: (path: string) => void
  /** Aborted and not shipped: what else Publish again would carry, besides this root. */
  againCarries?: Carried[]
  /** Aborted, then shipped another way: carried by a later root, or Mark shipped. */
  shippedOtherwise?: ShippedOtherwise
}

/**
 * A publish procedure, as the body of the root's card once Sign off is pressed (it replaces the
 * sign-off page, so Sign off never looks available twice). What it runs and what it ships, then
 * its steps in order: the sign-off merge first, then the rule's. A running `run` step counts up
 * and has Stop; a waiting `confirm` shows its text; a failed step shows why, its last lines and
 * a link to the whole output. Continue, Retry step, Skip step and Abort are the card's actions;
 * after an abort, Publish again and Mark shipped.
 *
 * @example
 * ```tsx
 * <ProcedureBody procedure={procedure} onStop={stop} onOpenOutput={open} />
 * ```
 */
export function ProcedureBody({ procedure, onStop, onOpenOutput, againCarries, shippedOtherwise }: ProcedureBodyProps) {
  const { steps, ended } = procedure
  const done = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length

  return (
    <div className="flex flex-col gap-4 pb-2">
      <div className="flex flex-col gap-1">
        <p className="text-sm">
          <span className="font-medium">{headline(procedure)}</span>
          <span className="text-text-muted"> · {procedure.description}</span>
        </p>
        <p className="text-xs text-text-muted">
          From <code className="font-mono">{procedure.startCommit}</code>
          {procedure.startedBy === 'publish-again' && ' (complete’s tip)'} · {done} of {steps.length} steps done
          {procedure.ships.length > 0 && <> · ships {procedure.ships.map(carriedText).join('; ')}</>}
        </p>
      </div>

      <Ending procedure={procedure} againCarries={againCarries} shippedOtherwise={shippedOtherwise} />

      <ol className="flex flex-col gap-2">
        {steps.map((step, i) => (
          <StepRow key={i} n={i + 1} step={step} ended={Boolean(ended)} onStop={onStop} onOpenOutput={onOpenOutput} />
        ))}
      </ol>
    </div>
  )
}

/** What the procedure is doing, or did, as the body's first words. */
function headline({ startedBy, kind, ended }: Procedure) {
  const lead = startedBy === 'sign-off' ? 'Signed off, ' : 'Published again, '
  if (ended?.how === 'finished') return `${lead}shipped as ${kind}`
  if (ended?.how === 'aborted') return `${lead}${kind} procedure aborted`
  return startedBy === 'sign-off' ? `Signed off, publishing as ${kind}` : `Publishing again as ${kind}`
}

/**
 * How a carried item reads in a list: a root by its title (and where it is), a rule change or a
 * hand commit by what it is.
 *
 * @example
 * ```ts
 * carriedText({ kind: 'endeavor', title: 'Gift cards', note: 'paused at step 3' }) // 'Gift cards, paused at step 3'
 * carriedText({ kind: 'commit', title: 'Bump vite', commit: '71be0c4' }) // 'your commit 71be0c4 “Bump vite”'
 * ```
 */
export function carriedText({ kind, title, note, commit }: Carried) {
  if (kind === 'rule change') return `rule change: ${title}`
  if (kind === 'commit') return `your commit ${commit ?? ''} “${title}”`.replace('  ', ' ')
  return note ? `${title}, ${note}` : title
}

const formatWhen = (iso: string) => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })

type EndingProps = { procedure: Procedure; againCarries?: Carried[]; shippedOtherwise?: ShippedOtherwise }

/**
 * One line once the procedure has ended: shipped; or aborted, with what Publish again would also
 * carry; or aborted and since shipped another way.
 */
function Ending({ procedure, againCarries = [], shippedOtherwise }: EndingProps) {
  if (!procedure.ended) return null
  const when = formatWhen(procedure.ended.at)
  if (procedure.ended.how === 'finished') {
    return (
      <p className="flex flex-row items-start gap-2 text-sm">
        <PackageCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
        <span>Shipped {when}.</span>
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="flex flex-row items-start gap-2 text-sm">
        <Ban className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
        <span>
          Aborted {when}. What earlier steps did elsewhere (pushes, pull requests) stays as it is.
          {!shippedOtherwise && (
            <span className="text-text-muted">
              {' '}
              It stays signed off and not shipped until you Publish again or Mark shipped, or a later root’s procedure carries it.
            </span>
          )}
        </span>
      </p>
      {!shippedOtherwise && againCarries.length > 0 && (
        <p className="flex flex-row items-start gap-2 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <span className="font-medium">Publish again also ships:</span> {againCarries.map(carriedText).join('; ')}
          </span>
        </p>
      )}
      {shippedOtherwise && (
        <p className="flex flex-row items-start gap-2 text-sm">
          <PackageCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          <span>
            {shippedOtherwise.how === 'carried' ? (
              <>
                Shipped {formatWhen(shippedOtherwise.at)}, carried by {shippedOtherwise.root}’s procedure (
                <code className="font-mono text-xs">{shippedOtherwise.procedure}</code>).
              </>
            ) : (
              <>Marked shipped by you {formatWhen(shippedOtherwise.at)}.</>
            )}
          </span>
        </p>
      )}
    </div>
  )
}

const STEP_ICONS: Record<ProcedureStep['status'], ReactNode> = {
  pending: <CircleDashed className="h-4 w-4 shrink-0 text-text-muted" />,
  running: <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" />,
  waiting: <Hand className="h-4 w-4 shrink-0 text-warning" />,
  done: <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />,
  skipped: <CornerDownRight className="h-4 w-4 shrink-0 text-text-muted" />,
  failed: <XCircle className="h-4 w-4 shrink-0 text-error" />,
}

type StepRowProps = { n: number; step: ProcedureStep; ended: boolean; onStop: () => void; onOpenOutput?: (path: string) => void }

function StepRow({ n, step, ended, onStop, onOpenOutput }: StepRowProps) {
  const now = useNow()
  const time =
    step.status === 'running' && step.startedAt !== undefined
      ? formatElapsed((now - step.startedAt) / 1000)
      : step.seconds !== undefined
        ? formatElapsed(step.seconds)
        : step.status === 'skipped'
          ? 'skipped'
          : null
  // After an abort, the steps never reached read as not run, not as still to come
  const muted = step.status === 'pending' || step.status === 'skipped'

  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex flex-row items-center gap-2 text-sm">
        <span className="w-4 shrink-0 text-right text-xs text-text-muted">{n}.</span>
        {STEP_ICONS[step.status]}
        <span className={`min-w-0 ${step.kind === 'confirm' ? '' : 'truncate'} ${muted ? 'text-text-muted' : ''} ${step.status === 'skipped' ? 'line-through' : ''}`} title={step.text}>
          {step.kind === 'merge' ? (
            <>
              {step.text} <span className="text-xs text-text-muted">(B-aide)</span>
            </>
          ) : step.kind === 'run' ? (
            <code className="font-mono text-xs">{step.text}</code>
          ) : (
            <>Confirm: {step.text}</>
          )}
        </span>
        <span className="ml-auto shrink-0 text-xs text-text-muted tabular-nums">{ended && step.status === 'pending' ? 'not run' : time}</span>
        {step.status === 'running' && (
          <button
            type="button"
            onClick={onStop}
            title="Stop this step: it fails with its output so far"
            className="flex shrink-0 flex-row items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-text-muted hover:bg-hover-1 hover:text-text transition-colors"
          >
            <Square className="h-3 w-3" />
            Stop
          </button>
        )}
      </div>

      {step.status === 'waiting' && (
        <p className="ml-12 w-fit rounded-md border border-warning/50 bg-warning/10 px-3 py-1.5 text-xs">
          Do this, then press Continue, or Abort.
        </p>
      )}

      {step.status === 'failed' && (
        <div className="ml-12 flex flex-col gap-1.5">
          {step.failure && <p className="text-xs text-error">{step.failure}</p>}
          {step.output && (
            <pre className="max-h-80 overflow-auto rounded-md border border-trim bg-background px-3 py-2 font-mono text-xs whitespace-pre">{step.output}</pre>
          )}
          {step.outputPath && !onOpenOutput && (
            <p className="flex flex-row items-start gap-1 text-xs text-text-muted">
              <FileText className="mt-0.5 h-3 w-3 shrink-0" />
              <span className="min-w-0 break-all">
                Whole output: <code className="font-mono select-all">{step.outputPath}</code>
              </span>
            </p>
          )}
          {step.outputPath && onOpenOutput && (
            <button
              type="button"
              onClick={() => onOpenOutput(step.outputPath!)}
              className="flex w-fit flex-row items-center gap-1 text-xs text-text-muted hover:text-text hover:underline underline-offset-2"
            >
              <FileText className="h-3 w-3" />
              Full output
            </button>
          )}
        </div>
      )}
    </li>
  )
}

type RuleStepsProps = {
  /** The mechanical rules in the order they run, each with its steps; an overridden rule has none and says why. */
  rules: { name: string; steps: ProcedureStep[]; overridden?: string }[]
  /** Rules left out because the change touched none of their `paths:`. */
  notMatched: string[]
  /** At an agent pipe's exit, a mechanical pipe's own run, or Sign-off's checks: only the heading differs. */
  at: 'exit' | 'pipe' | 'sign-off'
  pipeName: string
  onStop: () => void
}

/**
 * A run's mechanical rules as the card's body (planning/pipeline-build.md, chunk 5): each rule by
 * name with its steps, as a publish procedure shows them (`StepRow`). A running step has Stop; a
 * waiting `confirm` shows its text; a failed step shows why and its last lines. Continue, Retry
 * step, Skip step and Abort are the card's actions.
 *
 * @example
 * ```tsx
 * <RuleSteps rules={procedure.rules} notMatched={[]} at="pipe" pipeName="Lint" onStop={stop} />
 * ```
 */
export function RuleSteps({ rules, notMatched, at, pipeName, onStop }: RuleStepsProps) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-trim p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">{at === 'exit' ? `${pipeName}’s rules, before its offer` : at === 'sign-off' ? 'Checks, on the endeavor merged with complete' : `${pipeName}’s rules`}</div>
      {rules.length === 0 && <p className="text-sm text-text-muted">No mechanical rule to run.</p>}
      {rules.map((rule) => (
        <div key={rule.name} className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">{rule.name}</p>
          {rule.overridden !== undefined ? (
            <p className="text-xs text-text-muted">Overridden by you: {rule.overridden}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {rule.steps.map((step, i) => (
                <StepRow key={i} n={i + 1} step={step} ended={false} onStop={onStop} />
              ))}
            </ol>
          )}
        </div>
      ))}
      {notMatched.length > 0 && <p className="text-xs text-text-muted">Not run, since the change touches none of their paths: {notMatched.join(', ')}.</p>}
    </div>
  )
}
