import { Clock } from 'lucide-react'
import type { Progress } from './pipeline-strip'

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 })
const clock = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' })

/** The account's usage limit, while it's hit: when it resets, and how many runs are paused on it. */
export type UsageLimit = { resumesAt: string; paused: number }

/**
 * The heading over an endeavor's tree map: the root endeavor's name, then a muted line of how
 * many nodes the tree has, how many have an agent or script running right now, and how many
 * are complete. Pass it as the map's `header`. While the account's usage limit is hit, a chip
 * under that line says when it resets: every run pauses at once, so it's said once, here.
 *
 * @example
 * ```tsx
 * <EndeavorMapHeader title="Checkout" progress={[...rollUpProgress(nodes).values()]} />
 * ```
 */
export function EndeavorMapHeader({ title, progress, usageLimit }: { title: string; progress: Progress[]; usageLimit?: UsageLimit }) {
  const total = progress.length
  const share = (which: Progress) => percent.format(total ? progress.filter((p) => p === which).length / total : 0)

  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <div className="text-sm text-text-muted">
        {total} nodes / {share('working')} working / {share('complete')} complete
      </div>
      {usageLimit && (
        <span
          className="flex w-fit flex-row items-center gap-1.5 rounded-full border border-warning/50 bg-warning/10 px-2.5 py-0.5 text-xs text-warning"
          title={`${usageLimit.paused} run${usageLimit.paused === 1 ? '' : 's'} paused until then; each carries on by itself`}
        >
          <Clock className="h-3.5 w-3.5" />
          Usage limit · resumes {clock.format(new Date(usageLimit.resumesAt))}
        </span>
      )}
    </div>
  )
}
