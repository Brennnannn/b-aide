import { useEffect, useRef } from 'react'
import { FileDiff, Gavel, Loader2, Pencil, Square } from 'lucide-react'
import { Card } from '@ui'
import type { RunFailure } from '../../../shared/api-types'
import { Actions } from '../../components/actions'
import { MessageInput } from '../../components/endeavor/endeavor'
import { RunFailureView } from '../../components/endeavor/run-states'
import type { LegislatorTurn } from '../../../shared/api-types'
import { Markdown } from '../../components/markdown'
import { RULE_FIELDS } from '../../../shared/rule-draft'

/** A turn either agent's chat shows: the legislator's (`LegislatorTurn`) or the plumber's (`PlumberTurn`). */
type ChatTurn =
  | { kind: 'started' | 'note'; text: string }
  | { kind: 'you'; text: string; youEdited: string[] }
  | { kind: 'legislator' | 'plumber'; text: string; changed: string[] }

/** Who the chat is with: the legislator on a rule's page, the plumber on a pipe's (chunk 11). */
export type ChatAgent = { name: string; icon: typeof Gavel; fields: Record<string, string>; emptyNew: string; emptyExisting: string; placeholderNew: string; placeholder: string; workingText: string }

const LEGISLATOR: ChatAgent = {
  name: 'Legislator',
  icon: Gavel,
  fields: RULE_FIELDS,
  emptyNew: 'Describe the rule you want. The legislator drafts it on the left as it goes, and you can edit it there too.',
  emptyExisting: 'Tell the legislator what to change, or edit the rule yourself. Nothing runs until you send a message; it reads your edits when it does.',
  placeholderNew: 'Describe the rule',
  placeholder: 'Message the legislator',
  workingText: 'Working on the rule…',
}

type LegislatorChatProps = {
  turns: ChatTurn[] | LegislatorTurn[]
  agent?: ChatAgent
  /** The legislator is mid-turn: the form is locked and Save waits. */
  working: boolean
  /** Its last run failed: shown with Retry. */
  failure?: RunFailure
  onStop: () => void
  onRetry: () => void
  isNew: boolean
  onSend: (text: string) => void
}

/**
 * The legislator's side of the rule page: its conversation with you, and the box that brings it
 * back. Its edits land on the form beside it when its turn ends; under each reply, a line lists
 * the fields its turn changed, as code computed them. While it works, **Stop** ends its turn. A
 * failed run shows what happened, with **Retry**. B-aide's own notes (the rule changed on
 * `complete` meanwhile) show as muted lines.
 */
export function LegislatorChat({ turns: given, agent = LEGISLATOR, working, failure, onStop, onRetry, isNew, onSend }: LegislatorChatProps) {
  const turns = given as ChatTurn[]
  const AgentIcon = agent.icon
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A block body: newer Chromium's scrollIntoView returns a promise, which React would take for a cleanup
    end.current?.scrollIntoView({ block: 'end' })
  }, [turns.length, working, failure])

  return (
    <Card className="flex flex-col h-full min-h-0 overflow-hidden border border-trim">
      <div className="flex flex-row items-center justify-between gap-2 px-4 py-3 border-b border-trim">
        <h2 className="flex flex-row items-center gap-2 font-semibold">
          <AgentIcon className="h-4 w-4" />
          {agent.name}
        </h2>
        <span className="flex flex-row items-center gap-1.5 text-xs text-text-muted">
          {working ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Working
            </>
          ) : failure ? (
            <span className="text-error">Failed</span>
          ) : turns.some((turn) => turn.kind === 'legislator' || turn.kind === 'plumber') ? (
            'Your turn'
          ) : (
            'Not started'
          )}
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 flex flex-col gap-3">
        {turns.length === 0 && (
          <p className="text-sm text-text-muted">
            {isNew ? agent.emptyNew : agent.emptyExisting}
          </p>
        )}
        {turns.map((turn, i) => (
          <Turn key={i} turn={turn} agent={agent} />
        ))}
        {working && (
          <p className="flex flex-row items-center gap-2 text-sm text-text-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            {agent.workingText}
            <button
              type="button"
              onClick={onStop}
              title="Stop its turn"
              className="ml-auto flex flex-row items-center gap-1 rounded-md px-1.5 py-0.5 text-xs hover:bg-hover-1 hover:text-text transition-colors"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          </p>
        )}
        {!working && failure && (
          <div className="flex flex-col gap-2">
            <RunFailureView agent={`The ${agent.name.toLowerCase()}`} failure={failure} />
            <Actions actions={[{ label: 'Retry', color: 'var(--color-primary)', onClick: onRetry }]} />
          </div>
        )}
        <div ref={end} />
      </div>

      <div className="px-4 pt-3 pb-3 border-t border-trim">
        <MessageInput onSend={onSend} placeholder={isNew ? agent.placeholderNew : agent.placeholder} />
      </div>
    </Card>
  )
}

function Turn({ turn, agent }: { turn: ChatTurn; agent: ChatAgent }) {
  if (turn.kind === 'started') return <div className="rounded-md border border-trim bg-hover-1 px-3 py-2 text-sm text-text-muted whitespace-pre-wrap">{turn.text}</div>
  if (turn.kind === 'note') return <div className="text-sm text-text-muted whitespace-pre-wrap">B-aide: {turn.text}</div>

  return (
    <div className="flex flex-col gap-1">
      {turn.kind === 'you' && <FieldsLine icon={Pencil} label="You edited" fields={turn.youEdited} labels={agent.fields} />}
      <div className="text-sm font-semibold">{turn.kind === 'you' ? 'You' : agent.name}</div>
      {turn.kind === 'you' ? <div className="text-sm whitespace-pre-wrap">{turn.text}</div> : <Markdown text={turn.text} />}
      {(turn.kind === 'legislator' || turn.kind === 'plumber') && <FieldsLine icon={FileDiff} label="Changed" fields={turn.changed} labels={agent.fields} />}
    </div>
  )
}

/** "Changed: Description, Files", as code computed it. Nothing when no field changed. */
function FieldsLine({ icon: Icon, label, fields, labels }: { icon: typeof FileDiff; label: string; fields: string[]; labels: Record<string, string> }) {
  if (fields.length === 0) return null
  return (
    <p className="flex flex-row items-center gap-1.5 text-xs text-text-muted">
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {label}: {fields.map((field) => labels[field] ?? field).join(', ')}
    </p>
  )
}
