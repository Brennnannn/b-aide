import { Gauge, Palette, TriangleAlert } from 'lucide-react'
import { FormField, SelectField } from '@ui'
import { THEME_OPTIONS, type Settings } from '../settings-model'
import { Hint, useSettingsForm } from './shared'
import type { SettingsSection } from '../settings-section'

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
        info="Failures of one rule before B-aide stops and opens the task's Dialogue with you."
        className="p-2"
        validation={positiveWhole}
      />
    </div>
  )
}

export function LimitsSection() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row gap-4">
        <FormField<Settings>
          fieldName="limits.dailySpendUsd"
          type="number"
          min={0}
          step="0.01"
          label="Daily spend cap (USD)"
          placeholder="Off"
          className="p-2"
        />
        <FormField<Settings>
          fieldName="limits.endeavorSpendUsd"
          type="number"
          min={0}
          step="0.01"
          label="Per-endeavor spend cap (USD)"
          placeholder="Off"
          className="p-2"
        />
      </div>
      <Hint>
        Caps apply to API-key connections only, and stop new runs from starting; a run already going finishes. On a subscription,
        the dollar figure is an estimate at API prices, not what you pay. Hitting the subscription's usage limit pauses runs until it
        resets.
      </Hint>
      <UsageSummary />
    </div>
  )
}

// TEMPORARY: sample figures until the API reads `rate_limit_event` and `~/.b-aide/usage.jsonl`
const SAMPLE_SUBSCRIPTION = { utilization: 0.62, resetsAt: new Date(Math.ceil((Date.now() + 100 * 60_000) / 900_000) * 900_000).toISOString() }
const SAMPLE_API_SPEND = { todayUsd: 3.42, topEndeavor: { title: 'Checkout', usd: 19.96 } }

const money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })
const clock = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' })

/**
 * Where you stand, per connection (planning/settings.md, Limits): on a subscription, how much of
 * its usage limit is used and when it resets; on an API key, today's spend and the endeavor that
 * has spent most, each against its cap when one is set.
 */
function UsageSummary() {
  const { form } = useSettingsForm()
  const daily = Number(form.limits.dailySpendUsd) || null
  const perEndeavor = Number(form.limits.endeavorSpendUsd) || null
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="rounded-lg border border-trim p-3 flex flex-col gap-1.5">
        <span className="text-xs uppercase tracking-wider text-text-muted">Subscription usage</span>
        <Meter share={SAMPLE_SUBSCRIPTION.utilization} />
        <span className="text-sm">
          {Math.round(SAMPLE_SUBSCRIPTION.utilization * 100)}% of the limit used · resets {clock.format(new Date(SAMPLE_SUBSCRIPTION.resetsAt))}
        </span>
        <Hint>At the limit, runs pause and carry on by themselves when it resets.</Hint>
      </div>
      <div className="rounded-lg border border-trim p-3 flex flex-col gap-1.5">
        <span className="text-xs uppercase tracking-wider text-text-muted">API-key spend</span>
        {daily && <Meter share={SAMPLE_API_SPEND.todayUsd / daily} />}
        <span className="text-sm">
          Today {money.format(SAMPLE_API_SPEND.todayUsd)}
          {daily && <span className="text-text-muted"> of {money.format(daily)}</span>}
        </span>
        <span className="text-sm">
          Most by one endeavor: {SAMPLE_API_SPEND.topEndeavor.title}, {money.format(SAMPLE_API_SPEND.topEndeavor.usd)}
          {perEndeavor && <span className="text-text-muted"> of {money.format(perEndeavor)}</span>}
        </span>
        <Hint>From each run's logged cost. Each endeavor's own cost is on its card.</Hint>
      </div>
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
  description: 'When B-aide stops a task and asks you. Approving plans, overrides and rule changes are always yours.',
  Component: EscalationSection,
}

export const limitsSection: SettingsSection = { id: 'limits', label: 'Limits', icon: Gauge, description: 'What B-aide may spend, and where you stand.', Component: LimitsSection }
