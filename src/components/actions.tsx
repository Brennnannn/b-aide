import { Fragment, useState } from 'react'

export type ActionItem = {
  label: string
  /** Any CSS colour (`#16a34a`, `var(--color-error)`). Applied as a style, so it can't be purged. */
  color?: string
  /**
   * Ask before acting, for an action that can't be taken back (Abort, Mark shipped): pressing it
   * swaps the row for this question, the action again and Cancel.
   */
  confirm?: string
  onClick: () => void
}

/**
 * A row of plain-text actions separated by slashes, sized like body text rather than buttons:
 * `Finalize / Stop`. Each word is a real button for keyboard and screen readers. An action with
 * `confirm` asks first, in place: the row becomes its question, then `Abort / Cancel`; Cancel or
 * Escape puts the row back.
 *
 * @param {ActionItem[]} actions - The actions, in order
 * @param {string} [className] - Additional classes on the row
 *
 * @example
 * ```tsx
 * <Actions actions={[{ label: 'Continue', onClick: go }, { label: 'Abort', confirm: 'Abort the procedure? It can’t be undone.', onClick: abort }]} />
 * ```
 */
export function Actions({ actions, className = '' }: { actions: ActionItem[]; className?: string }) {
  const [asking, setAsking] = useState<string | null>(null)
  const pending = actions.find((action) => action.label === asking && action.confirm)
  if (actions.length === 0) return null

  if (pending) {
    const cancel = () => setAsking(null)
    return (
      <div
        className={`flex flex-row flex-wrap items-center gap-x-2 text-sm ${className}`}
        onKeyDown={(e) => {
          if (e.key === 'Escape') cancel()
        }}
      >
        <span className="text-text">{pending.confirm}</span>
        <ActionButton
          action={pending}
          autoFocus
          onClick={() => {
            cancel()
            pending.onClick()
          }}
        />
        <Slash />
        <ActionButton action={{ label: 'Cancel', color: 'var(--color-text-muted)' }} onClick={cancel} />
      </div>
    )
  }

  return (
    <div className={`flex flex-row flex-wrap items-center gap-x-2 text-sm ${className}`}>
      {actions.map((action, idx) => (
        <Fragment key={action.label}>
          {idx > 0 && <Slash />}
          <ActionButton action={action} onClick={action.confirm ? () => setAsking(action.label) : action.onClick} />
        </Fragment>
      ))}
    </div>
  )
}

function Slash() {
  return (
    <span className="text-text-muted" aria-hidden>
      /
    </span>
  )
}

type ActionButtonProps = { action: Pick<ActionItem, 'label' | 'color'>; onClick: () => void; autoFocus?: boolean }

function ActionButton({ action, onClick, autoFocus }: ActionButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      autoFocus={autoFocus}
      style={action.color ? { color: action.color } : undefined}
      className="font-medium text-text hover:underline underline-offset-4 cursor-pointer"
    >
      {action.label}
    </button>
  )
}
