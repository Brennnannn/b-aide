import { useEffect, useRef } from 'react'
import { FileDiff, Gavel, Loader2, Pencil, Square } from 'lucide-react'
import { Card } from '@ui'
import type { RunFailure } from '../../../shared/api-types'
import { Actions } from '../../components/actions'
import { MessageInput } from '../../components/endeavor/endeavor'
import { RunFailureView, formatElapsed, useNow } from '../../components/endeavor/run-states'
import { RULE_FIELDS, type RuleField } from './rule'
import type { LegislatorTurn } from './rule-change'

type LegislatorChatProps = {
  turns: LegislatorTurn[]
  /** The legislator is mid-turn: the form is locked and your messages wait. */
  working: boolean
  /** A `try_rule` running now: its command and when it started, with Stop (checks have no time limit). */
  trying: { command: string; startedAt: number } | null
  /** Its last run failed: shown with Retry. */
  failure?: RunFailure
  onStopTry: () => void
  onRetry: () => void
  isNew: boolean
  onSend: (text: string) => void
}

/**
 * The legislator's side of the rule page: its conversation with you, and the box that brings it
 * back. Its edits land on the form beside it as it makes them; under each reply, a line lists
 * the fields its turn changed. While it tries a command (`try_rule`), the command shows with its
 * time and **Stop**: the legislator can't read a message until the command returns, so stopping
 * is a control, not something you ask for. A failed run shows what happened, with **Retry**.
 */
export function LegislatorChat({ turns, working, trying, failure, onStopTry, onRetry, isNew, onSend }: LegislatorChatProps) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A block body: newer Chromium's scrollIntoView returns a promise, which React would take for a cleanup
    end.current?.scrollIntoView({ block: 'end' })
  }, [turns.length, working, trying, failure])

  return (
    <Card className="flex flex-col h-full min-h-0 overflow-hidden border border-trim">
      <div className="flex flex-row items-center justify-between gap-2 px-4 py-3 border-b border-trim">
        <h2 className="flex flex-row items-center gap-2 font-semibold">
          <Gavel className="h-4 w-4" />
          Legislator
        </h2>
        <span className="flex flex-row items-center gap-1.5 text-xs text-text-muted">
          {working ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Working
            </>
          ) : failure ? (
            <span className="text-error">Failed</span>
          ) : turns.some((turn) => turn.kind === 'legislator') ? (
            'Your turn'
          ) : (
            'Not started'
          )}
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 flex flex-col gap-3">
        {turns.length === 0 && (
          <p className="text-sm text-text-muted">
            {isNew
              ? 'Describe the rule you want. The legislator drafts it on the left as it goes, and you can edit it there too.'
              : 'Tell the legislator what to change, or edit the rule yourself. Nothing runs until you send a message; it reads your edits when it does.'}
          </p>
        )}
        {turns.map((turn, i) => (
          <Turn key={i} turn={turn} />
        ))}
        {working &&
          (trying ? (
            <Trying trying={trying} onStop={onStopTry} />
          ) : (
            <p className="flex flex-row items-center gap-2 text-sm text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              Working on the rule…
            </p>
          ))}
        {!working && failure && (
          <div className="flex flex-col gap-2">
            <RunFailureView agent="The legislator" failure={failure} />
            <Actions actions={[{ label: 'Retry', color: 'var(--color-primary)', onClick: onRetry }]} />
          </div>
        )}
        <div ref={end} />
      </div>

      <div className="px-4 pt-3 pb-3 border-t border-trim">
        <MessageInput onSend={onSend} placeholder={isNew ? 'Describe the rule' : 'Message the legislator'} />
      </div>
    </Card>
  )
}

/** A running `try_rule`: the command, how long it's run, and Stop, which kills it and tells the legislator. */
function Trying({ trying, onStop }: { trying: { command: string; startedAt: number }; onStop: () => void }) {
  const now = useNow()
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-trim px-3 py-2 text-sm">
      <span className="flex flex-row items-center gap-2 text-text-muted">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
        Trying it on the current code
        <span className="ml-auto text-xs tabular-nums">{formatElapsed((now - trying.startedAt) / 1000)}</span>
        <button
          type="button"
          onClick={onStop}
          title="Stop the command: the legislator is told how long it ran"
          className="flex flex-row items-center gap-1 rounded-md px-1.5 py-0.5 text-xs hover:bg-hover-1 hover:text-text transition-colors"
        >
          <Square className="h-3 w-3" />
          Stop
        </button>
      </span>
      <code className="font-mono text-xs">{trying.command}</code>
    </div>
  )
}

function Turn({ turn }: { turn: LegislatorTurn }) {
  if (turn.kind === 'started') return <div className="rounded-md border border-trim bg-hover-1 px-3 py-2 text-sm text-text-muted">{turn.text}</div>

  return (
    <div className="flex flex-col gap-1">
      {turn.kind === 'you' && <FieldsLine icon={Pencil} label="You edited" fields={turn.youEdited} />}
      <div className="text-sm font-semibold">{turn.kind === 'you' ? 'You' : 'Legislator'}</div>
      <div className="text-sm whitespace-pre-wrap">{turn.text}</div>
      {turn.kind === 'legislator' && <FieldsLine icon={FileDiff} label="Changed" fields={turn.changed} />}
    </div>
  )
}

/** "Changed: Description, Files", as code computed it. Nothing when no field changed. */
function FieldsLine({ icon: Icon, label, fields }: { icon: typeof FileDiff; label: string; fields: RuleField[] }) {
  if (fields.length === 0) return null
  return (
    <p className="flex flex-row items-center gap-1.5 text-xs text-text-muted">
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {label}: {fields.map((field) => RULE_FIELDS[field]).join(', ')}
    </p>
  )
}
