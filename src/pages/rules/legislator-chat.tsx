import { useEffect, useRef } from 'react'
import { FileDiff, Gavel, Loader2, Pencil } from 'lucide-react'
import { Card } from '@ui'
import { MessageInput } from '../../components/endeavor/endeavor'
import { RULE_FIELDS, type RuleField } from './rule'
import type { LegislatorTurn } from './rule-change'

type LegislatorChatProps = {
  turns: LegislatorTurn[]
  /** The legislator is mid-turn: the form is locked and your messages wait. */
  working: boolean
  isNew: boolean
  onSend: (text: string) => void
}

/**
 * The legislator's side of the rule page: its conversation with you, and the box that brings it
 * back. Its edits land on the form beside it as it makes them; under each reply, a line lists
 * the fields its turn changed.
 */
export function LegislatorChat({ turns, working, isNew, onSend }: LegislatorChatProps) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A block body: newer Chromium's scrollIntoView returns a promise, which React would take for a cleanup
    end.current?.scrollIntoView({ block: 'end' })
  }, [turns.length, working])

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
        {working && (
          <p className="flex flex-row items-center gap-2 text-sm text-text-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            Working on the rule…
          </p>
        )}
        <div ref={end} />
      </div>

      <div className="px-4 pt-3 pb-3 border-t border-trim">
        <MessageInput onSend={onSend} placeholder={isNew ? 'Describe the rule' : 'Message the legislator'} />
      </div>
    </Card>
  )
}

function Turn({ turn }: { turn: LegislatorTurn }) {
  if (turn.kind === 'started')
    return <div className="rounded-md border border-trim bg-hover-1 px-3 py-2 text-sm text-text-muted">{turn.text}</div>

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
