import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { RunFailure } from '../../../shared/api-types'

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
