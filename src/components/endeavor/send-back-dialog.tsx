import { useEffect, useRef, useState } from 'react'

type SendBackDialogProps = {
  /** Open while it's `true`. */
  open: boolean
  /** The pipe you're declining: it has no agent to read your words. */
  pipeName: string
  /** The earlier pipes it can go back to, in pipeline order. */
  pipes: { id: string; name: string; appliesTo: string }[]
  /** The nodes its unit covers, which you can name. */
  nodes: { id: string; title: string }[]
  onSend: (pipe: string, nodes: string[], text: string) => void
  onClose: () => void
}

/**
 * Decline on a pipe with no agent (planning/conceptual/pipeline.md, Left before it's fully
 * designed A; decided 2026-12-10): a concern you throw. A native `<dialog>`: the earlier pipe to
 * send it back to, the nodes whose work there is wrong (none: your words are the input of a run
 * of its own, a fix), and your words. The declined pipe waits until that pipe approves again.
 *
 * @example
 * ```tsx
 * <SendBackDialog open pipeName="Ship" pipes={[{ id: 'build', name: 'Build', appliesTo: 'artifact' }]} nodes={nodes} onSend={send} onClose={close} />
 * ```
 */
export function SendBackDialog({ open, pipeName, pipes, nodes, onSend, onClose }: SendBackDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const [pipe, setPipe] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [text, setText] = useState('')
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      setPipe(pipes[pipes.length - 1]?.id ?? '')
      setPicked([])
      setText('')
      dialog.showModal()
    } else if (!open && dialog.open) dialog.close()
  }, [open, pipes])
  const target = pipes.find((p) => p.id === pipe)
  // A pipe on single nodes needs at least one
  const needsNodes = target?.appliesTo === 'node'
  const ready = Boolean(target && text.trim() && (!needsNodes || picked.length))

  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-[30rem] max-w-[90vw] rounded-lg border border-trim bg-background p-4 text-text backdrop:bg-black/40">
      <form
        method="dialog"
        className="flex flex-col gap-3 text-sm"
        onSubmit={(event) => {
          if (!ready) {
            event.preventDefault()
            return
          }
          onSend(pipe, picked, text.trim())
        }}
      >
        <p>
          <span className="font-medium">Decline {pipeName}</span>: it has no agent to read your words, so send it back to an earlier pipe. {pipeName} waits until that pipe approves again.
        </p>
        <label className="flex flex-row items-center gap-2">
          Send back to
          <select value={pipe} onChange={(e) => setPipe(e.target.value)} className="rounded-md border border-trim bg-background px-2 py-1">
            {pipes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {nodes.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="pb-1 text-text-muted">{needsNodes ? 'On' : 'On (none: your words are a fix of its own)'}</legend>
            {nodes.map((n) => (
              <label key={n.id} className="flex flex-row items-center gap-2">
                <input type="checkbox" checked={picked.includes(n.id)} onChange={(e) => setPicked((now) => (e.target.checked ? [...now, n.id] : now.filter((x) => x !== n.id)))} />
                {n.title}
              </label>
            ))}
          </fieldset>
        )}
        <textarea
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          placeholder="What’s wrong, for the pipe you send it to"
          className="rounded-md border border-trim bg-background px-2 py-1.5"
        />
        <div className="flex flex-row justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} className="rounded-md px-3 py-1 text-text-muted hover:bg-hover-1">
            Cancel
          </button>
          <button type="submit" disabled={!ready} className="rounded-md bg-primary px-3 py-1 text-white disabled:opacity-50">
            Send back
          </button>
        </div>
      </form>
    </dialog>
  )
}
