import type { ReactNode } from 'react'
import { CheckCircle2, CircleDashed, CornerDownRight, FileText, Hand, Loader2, Square, XCircle } from 'lucide-react'
import type { ProcedureStep } from '../../../shared/api-types'
import { formatElapsed, useNow } from './run-states'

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
 * name with its steps (`StepRow`). A running step has Stop; a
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
