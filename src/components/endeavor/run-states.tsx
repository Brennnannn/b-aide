import { useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2, CircleDashed, Loader2, Square, TriangleAlert, XCircle } from 'lucide-react'
import type { CheckRun, RunFailure } from '../../../shared/api-types'

/** The time now, refreshed every `ms`, for elapsed timers. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return now
}

/** "4s", "2m 05s", "1h 03m". */
export function formatElapsed(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/**
 * A failed run, as the card's body: what stopped it, then the end of its output. Retry is the
 * card's action; it brings the agent back with a "carry on" instruction and a fresh turn count.
 *
 * @example
 * ```tsx
 * <RunFailureView agent="Build" failure={{ reason: 'turn-limit', detail: 'it reached its 150-turn limit', output }} />
 * ```
 */
export function RunFailureView({ agent, failure }: { agent: string; failure: RunFailure }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-row items-start gap-2 text-sm">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-error" />
        <span>
          <span className="font-medium">{agent} failed:</span> {failure.detail}. Its work so far is kept; Retry brings it back to carry on.
        </span>
      </p>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-text-muted">Last output</span>
        <pre className="max-h-80 overflow-auto rounded-md border border-trim bg-background px-3 py-2 font-mono text-xs whitespace-pre">{failure.output}</pre>
      </div>
    </div>
  )
}

const CHECK_ICONS: Record<CheckRun['status'], ReactNode> = {
  passed: <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />,
  failed: <XCircle className="h-4 w-4 shrink-0 text-error" />,
  running: <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" />,
  waiting: <CircleDashed className="h-4 w-4 shrink-0 text-text-muted" />,
}

/**
 * The review commands running at a task's `submit`: one row each, with its status and time. A
 * running one counts up and has Stop, which fails that rule with its output so far (checks have
 * no time limit, so only you can end one). A failed one shows its output.
 *
 * @example
 * ```tsx
 * <CheckRunsView heading="Checking task 1 at submit" checks={checks} onStop={(rule) => stop(rule)} />
 * ```
 */
export function CheckRunsView({ heading, checks, onStop }: { heading: string; checks: CheckRun[]; onStop: (rule: string) => void }) {
  const now = useNow()
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium">{heading}</h3>
      <ul className="flex flex-col gap-1.5">
        {checks.map((check) => (
          <li key={check.rule} className="flex flex-col gap-1.5">
            <div className="flex flex-row items-center gap-2 text-sm">
              {CHECK_ICONS[check.status]}
              <span className="font-mono text-xs">{check.rule}</span>
              <span className="ml-auto text-xs text-text-muted tabular-nums">
                {check.status === 'waiting'
                  ? 'waiting'
                  : check.status === 'running' && check.startedAt !== undefined
                    ? formatElapsed((now - check.startedAt) / 1000)
                    : check.seconds !== undefined && formatElapsed(check.seconds)}
              </span>
              {check.status === 'running' && (
                <button
                  type="button"
                  onClick={() => onStop(check.rule)}
                  title={`Stop ${check.rule}: it fails with its output so far`}
                  className="flex flex-row items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-text-muted hover:bg-hover-1 hover:text-text transition-colors"
                >
                  <Square className="h-3 w-3" />
                  Stop
                </button>
              )}
            </div>
            {check.status === 'failed' && check.output && (
              <pre className="ml-6 max-h-48 overflow-auto rounded-md border border-trim bg-background px-3 py-2 font-mono text-xs whitespace-pre">{check.output}</pre>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
