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
      <div className="max-w-xs">
        <FormField<Settings>
          fieldName="limits.maxConcurrentSessions"
          type="number"
          min={1}
          label="Sessions at once"
          info="Sessions over this wait in a queue until one finishes."
          className="p-2"
          validation={positiveWhole}
        />
      </div>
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

/** TEMPORARY: placeholder figures until the usage log (`~/.b-aide/usage.jsonl`) is read by the API. */
function UsageSummary() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="rounded-lg border border-trim p-3 flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wider text-text-muted">Subscription usage</span>
        <span className="text-sm">No usage recorded yet</span>
        <Hint>How close you are to the limit, and when it resets.</Hint>
      </div>
      <div className="rounded-lg border border-trim p-3 flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wider text-text-muted">API-key spend today</span>
        <span className="text-sm">$0.00</span>
        <Hint>From each run's logged cost.</Hint>
      </div>
    </div>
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

export const limitsSection: SettingsSection = { id: 'limits', label: 'Limits', icon: Gauge, description: 'How much runs at once, and what it may spend.', Component: LimitsSection }
