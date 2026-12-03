import type { RunFailure } from '../../../shared/api-types'
import type { RuleField, RuleForm } from './rule'

/**
 * One entry in a rule change's conversation with the legislator.
 * - `started`: how the change began when it didn't start here (a task's escalation, an accepted
 *   suggestion). Written by code from the starter's material.
 * - `you`: your message. `youEdited` is the fields you changed on the form since the legislator's
 *   last turn; code puts them in front of your message so the legislator knows, and shows them here.
 * - `legislator`: its reply. `changed` is the fields its turn changed, computed by code from the
 *   rule folder before and after the turn, never reported by the agent.
 */
export type LegislatorTurn =
  | { kind: 'started'; text: string }
  | { kind: 'you'; text: string; youEdited: RuleField[] }
  | { kind: 'legislator'; text: string; changed: RuleField[] }

/**
 * An open rule change: the legislator's branch, as the rule page shows it. The form shows
 * `working` (the branch's copy of the rule); the rule as it was is the version in effect.
 */
export type RuleChange = {
  turns: LegislatorTurn[]
  working: RuleForm
  /** A review command whose steps or files changed after the last `try_rule` run. */
  untried: boolean
  /** The last `try_rule` on the current code failed: what failed, for the note beside Save. */
  failsOnCurrent?: string
  /** The legislator's last run failed (turn limit, crash): what happened, for Retry. */
  failed?: RunFailure
}

/** Edits to a mechanical review rule's command can be tried; nothing else can (a publish try would push). */
export function isTriable(form: RuleForm): boolean {
  return form.type === 'review' && form.kind === 'mechanical'
}

/** The fields whose change makes a triable rule untried. */
export const TRIED_FIELDS: RuleField[] = ['steps', 'files']
