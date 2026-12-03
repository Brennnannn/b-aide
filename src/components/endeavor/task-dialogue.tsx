import { useEffect, useRef, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Disclosure } from '@ui'
import { MessageInput } from './endeavor'

/**
 * A turn in a task's Dialogue (`<task-id>.dialogue.md`): yours, the build session's (through
 * `reply`), or a line code writes (the escalation, an override granted, a rule change accepted).
 */
export type TaskDialogueTurn = { who: 'you' | 'claude' | 'code'; text: string }

type TaskDialogueProps = {
  turns: TaskDialogueTurn[]
  /** The rules failing on this task, the escalating one first: Override's and Change rule's choices. */
  failing: string[]
  /** Which control to open on arrival: the row's Override or Change rule. */
  start?: 'override' | 'change-rule'
  /** Your message to the build session. */
  onSend: (text: string) => void
  /** Grants a one-time override: code records it, and the build session comes back told the rule counts as passed. */
  onOverride: (rule: string, reason: string) => void
  /** The rule's page, where your first message to the legislator says what's wrong (it returns here). */
  ruleLink: (rule: string) => string
}

/**
 * An escalated task's Dialogue, shown in the side pane beside the plan (planning/agents.md, the
 * task's Dialogue): the turns so far, then the two controls only you have, then the message box.
 * **Override** is a native form: the rule (the failing one first) and a reason, both required, so
 * the browser stops an empty submit. **Change rule** picks the rule and opens its page; what's
 * wrong goes to the legislator there, as your first message, and Save or Cancel brings you back.
 *
 * @example
 * ```tsx
 * <TaskDialogue turns={turns} failing={['typecheck']} onSend={send} onOverride={grant} ruleLink={(rule) => `/rules/project/review/${rule}?from=…`} />
 * ```
 */
export function TaskDialogue({ turns, failing, start, onSend, onOverride, ruleLink }: TaskDialogueProps) {
  const reasonRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (start === 'override') reasonRef.current?.focus()
  }, [start])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 flex flex-col gap-3">
        {turns.map((turn, i) => (
          <Turn key={i} turn={turn} />
        ))}
      </div>

      <div className="flex flex-col gap-1 border-t border-trim px-4 pt-2 pb-3">
        <Disclosure title="Override" defaultOpen={start === 'override'}>
          <form
            className="flex flex-col gap-2 px-3 pb-2"
            onSubmit={(e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              onOverride(String(data.get('rule')), String(data.get('reason')).trim())
              e.currentTarget.reset()
            }}
          >
            <p className="text-xs text-text-muted">For this task only. Review counts the rule as passed on its next submit; sign-off runs it again and shows it as overridden.</p>
            <div className="flex flex-row gap-2">
              <select name="rule" defaultValue={failing[0]} className={fieldClass + ' max-w-36'}>
                {failing.map((rule) => (
                  <option key={rule}>{rule}</option>
                ))}
              </select>
              <input ref={reasonRef} name="reason" required placeholder="Reason" className={fieldClass + ' flex-1'} />
            </div>
            <Button type="submit" scheme="primary" className="w-fit px-3 py-1.5 text-sm">
              Grant override
            </Button>
          </form>
        </Disclosure>
        <Disclosure title="Change rule" defaultOpen={start === 'change-rule'}>
          <ChangeRule failing={failing} ruleLink={ruleLink} />
        </Disclosure>
        <div className="pt-1">
          <MessageInput onSend={onSend} placeholder="Reply to the build session" />
        </div>
      </div>
    </div>
  )
}

const fieldClass = 'min-w-0 rounded-lg border border-trim bg-background px-2 py-1.5 text-sm text-text placeholder-text-muted focus:border-primary focus:outline-none'

/** Picks the rule, then opens its page; the task stays escalated until the change is saved. */
function ChangeRule({ failing, ruleLink }: { failing: string[]; ruleLink: (rule: string) => string }) {
  const navigate = useNavigate()
  return (
    <form
      className="flex flex-col gap-2 px-3 pb-2"
      onSubmit={(e) => {
        e.preventDefault()
        navigate(ruleLink(String(new FormData(e.currentTarget).get('rule'))))
      }}
    >
      <p className="text-xs text-text-muted">Opens the rule’s page, where you tell the legislator what’s wrong. The task stays escalated until the change is saved.</p>
      <div className="flex flex-row items-center gap-2">
        <select name="rule" defaultValue={failing[0]} className={fieldClass + ' max-w-36'}>
          {failing.map((rule) => (
            <option key={rule}>{rule}</option>
          ))}
        </select>
        <Button type="submit" className="px-3 py-1.5 text-sm">
          Open the rule
        </Button>
      </div>
    </form>
  )
}

function Turn({ turn }: { turn: TaskDialogueTurn }): ReactNode {
  if (turn.who === 'code') return <p className="text-xs text-text-muted">{turn.text}</p>
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <span className="font-medium">{turn.who === 'you' ? 'You' : 'Claude'}</span>
      <p className="whitespace-pre-wrap">{turn.text}</p>
    </div>
  )
}
