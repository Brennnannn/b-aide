import type { ReactNode } from 'react'
import { Ban, CheckCircle2, CircleDashed, CornerDownRight, FileText, Hand, Loader2, PackageCheck, Square, XCircle } from 'lucide-react'
import type { Procedure, ProcedureStep } from '../../../shared/api-types'
import { formatElapsed, useNow } from './run-states'

type ProcedureBodyProps = {
  procedure: Procedure
  /** Stop on the running step: it fails with its output so far, then Retry step, Skip step or Abort. */
  onStop: () => void
  /** Opens a step's whole output (kept while the procedure is open). */
  onOpenOutput: (path: string) => void
}

/**
 * A publish procedure, as the body of the root's card once Sign off is pressed (it replaces the
 * sign-off page, so Sign off never looks available twice). What it runs and what it ships, then
 * its steps in order: the sign-off merge first, then the rule's. A running `run` step counts up
 * and has Stop; a waiting `confirm` shows its text; a failed step shows why, its last lines and
 * a link to the whole output. Continue, Retry step, Skip step and Abort are the card's actions.
 *
 * @example
 * ```tsx
 * <ProcedureBody procedure={procedure} onStop={stop} onOpenOutput={open} />
 * ```
 */
export function ProcedureBody({ procedure, onStop, onOpenOutput }: ProcedureBodyProps) {
  const { steps, ended } = procedure
  const done = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length

  return (
    <div className="flex flex-col gap-4 pb-2">
      <div className="flex flex-col gap-1">
        {procedure.kind === null ? (
          <p className="text-sm">
            <span className="font-medium">Signed off with Ship later.</span>{' '}
            <span className="text-text-muted">
              Nothing runs now. It waits under the project’s Publish, and ships with the next procedure that pushes.
            </span>
          </p>
        ) : (
          <p className="text-sm">
            <span className="font-medium">{headline(procedure)}</span>
            <span className="text-text-muted"> · {procedure.description}</span>
          </p>
        )}
        <p className="text-xs text-text-muted">
          From <code className="font-mono">{procedure.startCommit}</code> · {done} of {steps.length} steps done
          {procedure.ships.length > 0 && <> · ships {procedure.ships.join(', ')}</>}
        </p>
      </div>

      <Ending procedure={procedure} />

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
  const signedOff = startedBy === 'sign-off' ? 'Signed off, ' : ''
  if (ended?.how === 'finished') return `${signedOff}shipped as ${kind}`.replace(/^s/, 'S')
  if (ended?.how === 'aborted') return `${signedOff}${kind} procedure aborted`.replace(/^s/, 'S')
  return `${signedOff}publishing as ${kind}`.replace(/^p/, 'P')
}

/** One line once the procedure has ended: shipped, or aborted and waiting under Publish. */
function Ending({ procedure }: { procedure: Procedure }) {
  if (!procedure.ended) return null
  const when = new Date(procedure.ended.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
  return procedure.ended.how === 'finished' ? (
    <p className="flex flex-row items-start gap-2 text-sm">
      <PackageCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
      <span>Shipped {when}. The root has moved to Complete.</span>
    </p>
  ) : (
    <p className="flex flex-row items-start gap-2 text-sm">
      <Ban className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
      <span>
        Aborted {when}. It stays signed off and not shipped, and waits under the project’s Publish for the next procedure that pushes. What earlier steps
        did elsewhere (pushes, pull requests) stays as it is.
      </span>
    </p>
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

type StepRowProps = { n: number; step: ProcedureStep; ended: boolean; onStop: () => void; onOpenOutput: (path: string) => void }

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
        <span className={`min-w-0 truncate ${muted ? 'text-text-muted' : ''} ${step.status === 'skipped' ? 'line-through' : ''}`} title={step.text}>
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
          Do this, then press Continue. Nothing is locked while it waits, so other procedures can run.
        </p>
      )}

      {step.status === 'failed' && (
        <div className="ml-12 flex flex-col gap-1.5">
          {step.failure && <p className="text-xs text-error">{step.failure}</p>}
          {step.output && (
            <pre className="max-h-80 overflow-auto rounded-md border border-trim bg-background px-3 py-2 font-mono text-xs whitespace-pre">{step.output}</pre>
          )}
          {step.outputPath && (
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
