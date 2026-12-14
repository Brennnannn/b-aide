import { useEffect, useRef, useState } from 'react'

type OverrideDialogProps = {
  /** The rule to override, or `null` when the dialog is closed. */
  rule: string | null
  pipeName: string
  onOverride: (reason: string) => void
  onClose: () => void
}

/**
 * Asks why you override a rule that escalated (planning/rules.md, When a check keeps failing: a one-time
 * override). A native `<dialog>`: the reason is required, since the approval records it as
 * `B-aide-Override: <rule> (<reason>)`, and the agent reads it as your reply.
 *
 * @example
 * ```tsx
 * <OverrideDialog rule="no-todo" pipeName="Dialogue" onOverride={send} onClose={close} />
 * ```
 */
export function OverrideDialog({ rule, pipeName, onOverride, onClose }: OverrideDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const [reason, setReason] = useState('')
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (rule && !dialog.open) {
      setReason('')
      dialog.showModal()
    } else if (!rule && dialog.open) dialog.close()
  }, [rule])

  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-[28rem] max-w-[90vw] rounded-lg border border-trim bg-background p-4 text-text backdrop:bg-black/40">
      <form
        method="dialog"
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          if (!reason.trim()) {
            event.preventDefault()
            return
          }
          onOverride(reason.trim())
        }}
      >
        <p className="text-sm">
          <span className="font-medium">Override {rule}</span> on this unit: it counts as passed until {pipeName}’s approval lands, which records it with your reason.
        </p>
        <textarea
          autoFocus
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          placeholder="Why it’s fine to pass here"
          className="rounded-md border border-trim bg-background px-2 py-1.5 text-sm"
        />
        <div className="flex flex-row justify-end gap-2 text-sm">
          <button type="button" onClick={() => ref.current?.close()} className="rounded-md px-3 py-1 text-text-muted hover:bg-hover-1">
            Cancel
          </button>
          <button type="submit" disabled={!reason.trim()} className="rounded-md bg-primary px-3 py-1 text-white disabled:opacity-50">
            Override
          </button>
        </div>
      </form>
    </dialog>
  )
}
