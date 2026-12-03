import { Link } from 'react-router-dom'
import { CheckCircle2, XCircle } from 'lucide-react'
import { Disclosure } from '@ui'
import type { ReviewRound, ReviewVerdict, RuleSuggestion } from '../../../shared/api-types'
import { Actions } from '../actions'

type ReviewLogProps = {
  rounds: ReviewRound[]
  /** Accept starts the legislator with the suggestion and opens the rule's page; Dismiss records it as declined. */
  onSuggestion: (suggestion: RuleSuggestion, answer: 'accept' | 'dismiss') => void
  /** The rule page an accepted suggestion's change is open on. */
  suggestionLink: (suggestion: RuleSuggestion) => string
}

/** How many suggestions in `rounds` wait on you. */
export function openSuggestions(rounds: ReviewRound[] = []) {
  return rounds.flatMap((round) => round.verdicts).filter((verdict) => verdict.suggestion?.state === 'open').length
}

/**
 * A task's review log (planning/agents.md, Review session: `verdict`): one round per review
 * session, newest first, each with its commit and a verdict per agent review rule. A failed
 * verdict lists its problems as the build session got them (where, what, the fix). A `suggest_rule`
 * sits under the verdict it came with, with **Accept** and **Dismiss**. The newest round is open,
 * and so is any older one holding a suggestion that waits on you.
 *
 * @example
 * ```tsx
 * <ReviewLog rounds={run.reviews} onSuggestion={answer} suggestionLink={(s) => link(s)} />
 * ```
 */
export function ReviewLog({ rounds, onSuggestion, suggestionLink }: ReviewLogProps) {
  const newestFirst = rounds.map((round, i) => ({ round, n: i + 1 })).reverse()
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-sm font-medium">
        Review <span className="font-normal text-text-muted">· {rounds.length === 1 ? '1 round' : `${rounds.length} rounds`}</span>
      </h3>
      {newestFirst.map(({ round, n }, i) => (
        <Disclosure
          key={round.commit}
          title={
            <span className="font-normal">
              Round {n} <span className="text-text-muted">· </span>
              <code className="font-mono text-xs text-text-muted">{round.commit}</code>
              {round.verdicts.every((verdict) => verdict.pass) ? <span className="text-xs text-success"> · passed</span> : <span className="text-xs text-error"> · failed</span>}
            </span>
          }
          defaultOpen={i === 0 || openSuggestions([round]) > 0}
          className="-ml-3"
        >
          <ul className="flex flex-col gap-2 px-3 pb-2">
            {round.verdicts.map((verdict) => (
              <Verdict key={verdict.rule} verdict={verdict} onSuggestion={onSuggestion} suggestionLink={suggestionLink} />
            ))}
          </ul>
        </Disclosure>
      ))}
    </div>
  )
}

function Verdict({ verdict, onSuggestion, suggestionLink }: { verdict: ReviewVerdict } & Omit<ReviewLogProps, 'rounds'>) {
  return (
    <li className="flex flex-col gap-1.5">
      <span className="flex flex-row items-center gap-2">
        {verdict.pass ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" /> : <XCircle className="h-4 w-4 shrink-0 text-error" />}
        <span className="font-mono text-xs">{verdict.rule}</span>
      </span>
      {verdict.problems && verdict.problems.length > 0 && (
        <ul className="ml-6 flex flex-col gap-1">
          {verdict.problems.map((problem, i) => (
            <li key={i} className="text-sm">
              <code className="font-mono text-xs">
                {problem.file}
                {problem.line !== undefined && `:${problem.line}`}
              </code>{' '}
              {problem.what} <span className="text-text-muted">Fix: {problem.fix}</span>
            </li>
          ))}
        </ul>
      )}
      {verdict.suggestion && <Suggestion suggestion={verdict.suggestion} onSuggestion={onSuggestion} suggestionLink={suggestionLink} />}
    </li>
  )
}

/** What a suggestion proposes, in a sentence: a change to a named rule, or a new one. */
function suggestionHeading(suggestion: RuleSuggestion) {
  return suggestion.name ? (
    <>
      Suggests changing {suggestion.type} rule <span className="font-mono text-xs">{suggestion.name}</span>
    </>
  ) : (
    <>Suggests a new {suggestion.type} rule</>
  )
}

/**
 * A `suggest_rule`, boxed under its verdict. Open: **Accept** / **Dismiss**. Accepted: the
 * legislator has it, with a link back to the change. Done: saved. Dismissed: kept, muted, so the
 * per-rule log shows it was declined.
 */
function Suggestion({ suggestion, onSuggestion, suggestionLink }: { suggestion: RuleSuggestion } & Omit<ReviewLogProps, 'rounds'>) {
  const declined = suggestion.state === 'declined'
  return (
    <div className={`ml-6 flex flex-col gap-1.5 rounded-md border px-3 py-2 text-sm ${declined ? 'border-trim text-text-muted' : 'border-primary/50'}`}>
      <p className="text-xs font-medium">{suggestionHeading(suggestion)}</p>
      <p>{suggestion.proposal}</p>
      {suggestion.state === 'open' && (
        <Actions
          actions={[
            { label: 'Accept', color: 'var(--color-primary)', onClick: () => onSuggestion(suggestion, 'accept') },
            { label: 'Dismiss', color: 'var(--color-text-muted)', onClick: () => onSuggestion(suggestion, 'dismiss') },
          ]}
        />
      )}
      {suggestion.state === 'accepted' && (
        <p className="text-xs text-text-muted">
          Accepted: the legislator has it.{' '}
          <Link to={suggestionLink(suggestion)} className="text-text hover:underline underline-offset-2">
            Open the change
          </Link>
        </p>
      )}
      {suggestion.state === 'done' && <p className="text-xs text-success">Accepted, and the rule change is saved.</p>}
      {declined && <p className="text-xs">Dismissed.</p>}
    </div>
  )
}
