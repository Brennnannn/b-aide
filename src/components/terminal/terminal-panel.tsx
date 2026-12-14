import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { ChevronDown, Plus, SquareTerminal, X } from 'lucide-react'
import { useCurrentWorktree } from '../../lib/current-worktree'
import { useKeybind } from '../../lib/settings-context'
import { terminals, useTerminals, type TerminalTab } from './terminal-store'

/** Below this the panel closes when you let go; it never grows past the window less this. */
const MIN_HEIGHT = 80
const KEEP_ABOVE = 160

/**
 * The terminal panel (planning/ui-todo.md, Terminal panel), at the bottom of every page under the work area.
 * Open it with Ctrl+` or by dragging up from the window's bottom edge; it opens on a terminal in
 * the worktree of what you're looking at (the open endeavor's, or the project folder elsewhere),
 * reusing one already there. Drag its top edge to resize, below `MIN_HEIGHT` to close it. Each
 * terminal is a tab; **+** adds another in the current worktree. A terminal you never typed in
 * closes when you leave the page it was opened on; one you've used stays until you close its tab,
 * and keeps running while the panel is closed.
 *
 * Dragging uses pointer capture on the handle, so the drag follows the pointer anywhere in the
 * window without document-level listeners.
 */
export function TerminalPanel() {
  const { open, height, tabs, active } = useTerminals()
  const worktree = useCurrentWorktree()
  const { pathname } = useLocation()

  useKeybind('terminal', () => terminals.toggle(worktree, pathname))

  // Floating things at the bottom right (the notification tray) sit above the panel
  useEffect(() => {
    document.documentElement.style.setProperty('--terminal-height', `${open ? height : 0}px`)
  }, [open, height])

  // Leaving a page closes the terminals opened there that were never used
  const lastPath = useRef(pathname)
  useEffect(() => {
    if (lastPath.current !== pathname) terminals.left(lastPath.current)
    lastPath.current = pathname
  }, [pathname])

  const drag = useRef<{ moved: boolean } | null>(null)
  const heightAt = (clientY: number) => Math.min(window.innerHeight - KEEP_ABOVE, window.innerHeight - clientY)
  const handleProps = {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { moved: false }
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!drag.current) return
      drag.current.moved = true
      const next = heightAt(e.clientY)
      if (open) terminals.resize(next)
      else if (next > 24) terminals.show(worktree, pathname, next)
    },
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (drag.current?.moved && heightAt(e.clientY) < MIN_HEIGHT) terminals.hide()
      drag.current = null
    },
  }

  if (!open)
    return (
      <div
        {...handleProps}
        title="Drag up for a terminal (Ctrl+`)"
        className="group relative h-1.5 shrink-0 cursor-row-resize touch-none"
      >
        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-transparent transition-colors group-hover:bg-primary/60" />
      </div>
    )

  const tab = tabs.find((t) => t.id === active) ?? tabs[0]
  return (
    <section aria-label="Terminal" className="relative flex shrink-0 flex-col border-t border-trim bg-surface" style={{ height }}>
      <div {...handleProps} className="absolute inset-x-0 -top-1 h-2 cursor-row-resize touch-none hover:bg-primary/40 transition-colors" title="Drag to resize" />
      <div className="flex flex-row items-center gap-1 border-b border-trim px-2 py-1 text-xs">
        <div role="tablist" className="flex min-w-0 flex-row items-center gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <div
              key={t.id}
              role="tab"
              aria-selected={t.id === tab?.id}
              className={`group flex shrink-0 flex-row items-center gap-1.5 rounded-md py-1 pl-2 pr-1 ${t.id === tab?.id ? 'bg-hover-1 text-text' : 'text-text-muted hover:text-text'}`}
            >
              {/* Italic until used, like an editor's preview tab: it closes when you leave the page */}
              <button
                type="button"
                onClick={() => terminals.activate(t.id)}
                className={`flex flex-row items-center gap-1.5 cursor-pointer ${t.touched ? '' : 'italic'}`}
                title={t.touched ? t.worktree.path : `${t.worktree.path}
Closes when you leave this page unless you use it`}
              >
                <SquareTerminal className="h-3.5 w-3.5" />
                {t.worktree.label}
              </button>
              <button type="button" onClick={() => terminals.close(t.id)} title="Close this terminal" className="rounded p-0.5 opacity-60 hover:bg-hover-2 hover:opacity-100">
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          <button type="button" onClick={() => terminals.add(worktree, pathname)} title={`New terminal in ${worktree.label}`} className="rounded-md p-1 text-text-muted hover:bg-hover-1 hover:text-text">
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <span className="ml-auto truncate pl-3 font-mono text-text-muted">{tab?.worktree.path}</span>
        <button type="button" onClick={terminals.hide} title="Hide the panel (Ctrl+`); terminals keep running" className="rounded-md p-1 text-text-muted hover:bg-hover-1 hover:text-text">
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>
      {tab && <TerminalView key={tab.id} tab={tab} />}
    </section>
  )
}

/** One terminal: its output, then a prompt you type at. Clicking anywhere in it focuses the prompt. */
function TerminalView({ tab }: { tab: TerminalTab }) {
  const input = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [tab.lines.length])
  const prompt = `PS ${tab.worktree.path}>`

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 font-mono text-xs leading-relaxed" onClick={() => input.current?.focus()}>
      {tab.lines.map((line, i) => (
        <div key={i} className={`whitespace-pre-wrap ${line.kind === 'note' ? 'text-text-muted' : ''}`}>
          {line.kind === 'in' ? (
            <>
              <span className="text-text-muted">{prompt}</span> {line.text}
            </>
          ) : (
            line.text || ' '
          )}
        </div>
      ))}
      <div ref={end} className="flex flex-row items-center gap-1">
        <span className="shrink-0 text-text-muted">{prompt}</span>
        <input
          ref={input}
          autoFocus
          aria-label="Command"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent outline-none"
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            terminals.run(tab.id, e.currentTarget.value)
            e.currentTarget.value = ''
          }}
        />
      </div>
    </div>
  )
}
