import { useEffect, useState } from 'react'
import { Gauge, Palette, TriangleAlert } from 'lucide-react'
import { FormField, SelectField } from '@ui'
import { THEME_OPTIONS, type Settings } from '../settings-model'
import { Hint } from './shared'
import type { SettingsSection } from '../settings-section'
import type { SubscriptionLimit } from '../../../../shared/api-types'
import { api } from '../../../lib/api'

const positiveWhole = (value: unknown) => (value === '' || /^[1-9]\d*$/.test(String(value)) ? undefined : ['A whole number, 1 or more'])

export function GeneralSection() {
  return (
    <div className="max-w-xs">
      <SelectField<Settings>
        fieldName="theme"
        label="Theme"
        options={THEME_OPTIONS}
        info="System follows Windows' light or dark setting, and changes when it does."
        className="p-2"
      />
    </div>
  )
}

export function EscalationSection() {
  return (
    <div className="max-w-xs">
      <FormField<Settings>
        fieldName="escalateAfter"
        type="number"
        min={1}
        label="Escalate after"
        info="Times one rule may fail at a pipe's exit before the run stops and asks you: Override the rule or reply."
        className="p-2"
        validation={positiveWhole}
      />
    </div>
  )
}

export function LimitsSection() {
  return (
    <div className="flex flex-col gap-4">
      <SubscriptionUsage />
      <Hint>
        Hitting the subscription's usage limit pauses runs until it resets; they carry on by themselves. Spend caps for API-key
        connections come once runs can use one.
      </Hint>
    </div>
  )
}

const clock = new Intl.DateTimeFormat('en', { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const ago = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/** How long ago an ISO time was, roughly: "5 minutes ago", "yesterday". */
function since(iso: string) {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000)
  if (minutes > -60) return ago.format(minutes, 'minute')
  if (minutes > -60 * 24) return ago.format(Math.round(minutes / 60), 'hour')
  return ago.format(Math.round(minutes / (60 * 24)), 'day')
}

/** What the CLI calls each standing, in words. */
const STANDING: Record<string, string> = { allowed: 'Within the limit', allowed_warning: 'Close to the limit', rejected: 'At the limit' }

/**
 * Where you stand on the subscription (planning/settings.md, Limits): the latest reading a run
 * saw (`rate_limit_event`), its share used when the CLI gives one, and when it resets. Nothing
 * before the first run on a subscription login sends one.
 */
function SubscriptionUsage() {
  const [limit, setLimit] = useState<SubscriptionLimit | null | undefined>(undefined)
  useEffect(() => {
    api
      .subscriptionLimit()
      .then((r) => setLimit(r.limit))
      .catch(() => setLimit(null))
  }, [])
  const reset = limit?.resetsAt ? new Date(limit.resetsAt) : null
  const resetPassed = reset !== null && reset.getTime() < Date.now()
  return (
    <div className="max-w-md rounded-lg border border-trim p-3 flex flex-col gap-1.5">
      <span className="text-xs uppercase tracking-wider text-text-muted">Subscription usage</span>
      {limit === undefined ? (
        <span className="text-sm text-text-muted">Loading…</span>
      ) : limit === null ? (
        <span className="text-sm text-text-muted">No reading yet. The next run on a subscription login brings one.</span>
      ) : (
        <>
          {limit.utilization !== null && !resetPassed && <Meter share={limit.utilization} />}
          <span className="text-sm">
            {resetPassed
              ? 'The last window has reset since'
              : limit.utilization !== null
                ? `${Math.round(limit.utilization * 100)}% of the limit used`
                : (STANDING[limit.status] ?? limit.status)}
            {reset && !resetPassed && ` · resets ${clock.format(reset)}`}
          </span>
          <span className="text-xs text-text-muted">
            As of the last run, {since(limit.at)}
            {limit.kind && ` · ${limit.kind.replace(/_/g, ' ')} window`}
          </span>
        </>
      )}
    </div>
  )
}

/** A thin bar filled to `share` (0 to 1), warning-coloured past 80%. */
function Meter({ share }: { share: number }) {
  const clamped = Math.min(1, Math.max(0, share))
  return (
    <span className="h-1.5 w-full rounded-full bg-hover-1">
      <span className={`block h-1.5 rounded-full ${clamped > 0.8 ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${Math.round(clamped * 100)}%` }} />
    </span>
  )
}

export const generalSection: SettingsSection = { id: 'general', label: 'General', icon: Palette, Component: GeneralSection }

export const escalationSection: SettingsSection = {
  id: 'escalation',
  label: 'Escalation',
  icon: TriangleAlert,
  description: 'When a run stops and asks you. Accepting approvals, overrides and rule changes are always yours.',
  Component: EscalationSection,
}

export const limitsSection: SettingsSection = { id: 'limits', label: 'Limits', icon: Gauge, description: 'Where you stand on your subscription.', Component: LimitsSection }
