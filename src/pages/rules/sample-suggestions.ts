import { useSyncExternalStore } from 'react'
import type { RuleSuggestion } from '../../../shared/api-types'
import type { RuleField, RuleForm } from './rule'
import type { RuleChange } from './rule-change'

// TEMPORARY: what code keeps for each `suggest_rule` (its state) and what an accepted one hands
// the legislator (its case, and the legislator's first reply), for designing the review log and
// the rule page it opens. Delete once suggestions come from the review sessions' verdicts.

type SuggestionCase = {
  /** Code's line opening the conversation: where the suggestion came from, and what it says. */
  started: string
  /** The legislator's first turn, already done by the time you arrive. */
  reply: string
  edit: (form: RuleForm) => RuleForm
  /** The fields that turn changed. */
  changed: RuleField[]
}

const REPLAY_CHECK = `// Replays each Stripe fixture twice and fails if the second delivery does anything
import { readdirSync } from 'node:fs'
import { replay, countWrites } from '../../../../server/webhooks/test-harness.ts'

let failed = false
for (const file of readdirSync('server/webhooks/__fixtures__')) {
  await replay(file)
  const before = await countWrites()
  await replay(file)
  if ((await countWrites()) !== before) {
    console.log(\`\${file}: the second delivery wrote again\`)
    failed = true
  }
}
process.exit(failed ? 1 : 0)
`

const CASES: Record<string, SuggestionCase> = {
  'sg-idempotent': {
    started:
      'From Refunds › task 2 (Refund emails), review of e07b3f1: api-contract passed, and suggests changing build rule stripe-webhooks: “Say that every handler is idempotent: record event.id in processed_events in the same transaction as its work, and return 200 without acting on an event already recorded. Stripe delivers an event more than once.”',
    reply:
      'Added it to the instructions as its own paragraph, naming processed_events since task 2 created it. Build rules guide the session rather than check it, so nothing can be tried; if you want it enforced, a review command could replay each fixture twice (there’s a separate suggestion for that).',
    edit: (form) => ({
      ...form,
      instructions: `${form.instructions}\n\nEvery handler is idempotent: record event.id in processed_events in the same transaction as its work, and return 200 without acting on an event already recorded. Stripe delivers an event more than once.`,
    }),
    changed: ['instructions'],
  },
  'sg-replay': {
    started:
      'From Refunds › task 2 (Refund emails), review of 9c41e2a: api-contract failed, and suggests a new review rule: “A command that replays each event in server/webhooks/__fixtures__ twice against a test database and fails if the second delivery writes anything or sends an email.”',
    reply:
      'Drafted webhook-replay as a command, using the test harness task 2 added rather than a new one. Tried on 9c41e2a: fails (charge.refunded.json sent the email twice), as it should. Tried on the current code: passes (6.2s).',
    edit: (form) => ({
      ...form,
      kind: 'mechanical',
      name: 'webhook-replay',
      description: 'Delivering a Stripe event twice does its work once.',
      steps: [{ type: 'run', text: 'node b-aide/rules/review/webhook-replay/replay.mjs' }],
      files: [{ path: 'replay.mjs', content: REPLAY_CHECK }],
    }),
    changed: ['kind', 'name', 'description', 'steps', 'files'],
  },
}

/** The open change an accepted suggestion starts with, on `form` (the rule as it is, or a blank one). */
export function suggestionChange(id: string, form: RuleForm): RuleChange | undefined {
  const sample = CASES[id]
  if (!sample) return undefined
  return {
    turns: [
      { kind: 'started', text: sample.started },
      { kind: 'legislator', text: sample.reply, changed: sample.changed },
    ],
    working: sample.edit(form),
    untried: false,
  }
}

/**
 * The rule page an accepted suggestion opens, with `?suggestion=` for its case and `?from=` back:
 * the rule's own page for a change, the new-rule page for a new one.
 */
export function suggestionLink(suggestion: RuleSuggestion, from: string) {
  const query = `suggestion=${suggestion.id}&from=${encodeURIComponent(from)}`
  return suggestion.name ? `/rules/project/${suggestion.type}/${suggestion.name}?${query}` : `/rules/new?scope=project&type=${suggestion.type}&${query}`
}

let states: Record<string, RuleSuggestion['state']> = {}
const listeners = new Set<() => void>()

/** Code's state for each suggestion you've acted on, kept across pages like the real store. */
export const sampleSuggestions = {
  set(id: string, state: RuleSuggestion['state']) {
    states = { ...states, [id]: state }
    listeners.forEach((listener) => listener())
  },
}

export function useSuggestionStates() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => states,
  )
}
