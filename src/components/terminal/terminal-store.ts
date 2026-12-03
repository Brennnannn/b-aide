import { useSyncExternalStore } from 'react'

/** Where a terminal runs: a worktree (or the project folder), named for the tab, with its port. */
export type Worktree = { key: string; label: string; path: string; port?: number }

export type TerminalLine = { kind: 'in' | 'out' | 'note'; text: string }

/**
 * One terminal. `touched` is whether you've typed a command in it: an untouched terminal closes
 * when you leave the page it was opened on (`openedOn`), a touched one stays until you close it.
 */
export type TerminalTab = { id: string; worktree: Worktree; lines: TerminalLine[]; touched: boolean; openedOn: string }

type State = { open: boolean; height: number; tabs: TerminalTab[]; active: string | null }

let state: State = { open: false, height: 260, tabs: [], active: null }
const listeners = new Set<() => void>()
let nextId = 1

function set(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

const newTab = (worktree: Worktree, pathname: string): TerminalTab => ({
  id: `t${nextId++}`,
  worktree,
  touched: false,
  openedOn: pathname,
  lines: [{ kind: 'note', text: `${worktree.label} · ${worktree.path}${worktree.port ? ` · PORT=${worktree.port}` : ''}` }],
})

/** The tab for `worktree`, reusing one already open there, else a new one. */
function ensureTab(tabs: TerminalTab[], worktree: Worktree, pathname: string): { tabs: TerminalTab[]; id: string } {
  const existing = tabs.find((tab) => tab.worktree.key === worktree.key)
  if (existing) return { tabs, id: existing.id }
  const tab = newTab(worktree, pathname)
  return { tabs: [...tabs, tab], id: tab.id }
}

/**
 * The terminal panel's state, shared by the whole app so terminals keep running as you move
 * between pages. TEMPORARY: commands are scripted (`sampleOutput`); the real panel will run a
 * shell in the worktree through node-pty and draw it with xterm.js.
 */
export const terminals = {
  /** Ctrl+`: closes the panel if it's open; otherwise opens it on the current worktree's terminal. */
  toggle(worktree: Worktree, pathname: string) {
    if (state.open) return set({ open: false })
    terminals.show(worktree, pathname)
  },
  /** Opens the panel on the current worktree's terminal (starting one if there's none), at `height` if given. */
  show(worktree: Worktree, pathname: string, height?: number) {
    const { tabs, id } = ensureTab(state.tabs, worktree, pathname)
    set({ open: true, tabs, active: id, ...(height !== undefined ? { height } : {}) })
  },
  hide: () => set({ open: false }),
  resize: (height: number) => set({ height }),
  /** "+": another terminal in the current worktree, beside any already there. */
  add(worktree: Worktree, pathname: string) {
    const tab = newTab(worktree, pathname)
    set({ open: true, tabs: [...state.tabs, tab], active: tab.id })
  },
  activate: (id: string) => set({ active: id }),
  close(id: string) {
    const tabs = state.tabs.filter((tab) => tab.id !== id)
    set({ tabs, active: state.active === id ? (tabs.at(-1)?.id ?? null) : state.active, open: state.open && tabs.length > 0 })
  },
  /** Runs `command` in a terminal, which from then on stays open when you leave the page. */
  run(id: string, command: string) {
    const tabs = state.tabs.map((tab) => {
      if (tab.id !== id) return tab
      if (command.trim() === 'clear') return { ...tab, touched: true, lines: [] }
      const lines: TerminalLine[] = [{ kind: 'in', text: command }, ...sampleOutput(command, tab.worktree).map((text) => ({ kind: 'out' as const, text }))]
      return { ...tab, touched: true, lines: [...tab.lines, ...lines] }
    })
    set({ tabs })
  },
  /** You left `from`: terminals opened there that you never typed in close. */
  left(from: string) {
    const tabs = state.tabs.filter((tab) => tab.touched || tab.openedOn !== from)
    if (tabs.length === state.tabs.length) return
    set({ tabs, active: tabs.some((tab) => tab.id === state.active) ? state.active : (tabs.at(-1)?.id ?? null), open: state.open && tabs.length > 0 })
  },
}

export function useTerminals() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}

/** TEMPORARY: what a few commands print, so the panel can be tried before a shell runs behind it. */
function sampleOutput(command: string, worktree: Worktree): string[] {
  const cmd = command.trim()
  if (cmd === '') return []
  if (cmd === 'pnpm dev')
    return [`> vite --port ${worktree.port ?? 5173}`, '', '  VITE v7.2.0  ready in 412 ms', '', `  ➜  Local:   http://localhost:${worktree.port ?? 5173}/`]
  if (cmd === 'git status') return [`On branch ${worktree.key.startsWith('project') ? 'main' : `b-aide/${worktree.key}`}`, 'nothing to commit, working tree clean']
  if (cmd.startsWith('git log'))
    return ['e07b3f1 Refund emails: idempotent webhook handler', '9c41e2a Refund emails: send from charge.refunded', '4b2d8aa Ledger entries for refunds']
  if (cmd === 'ls' || cmd === 'dir') return ['b-aide  node_modules  public  server  src  index.html  package.json  pnpm-lock.yaml']
  return [`(sample terminal: “${cmd}” doesn’t run yet; try pnpm dev, git status, git log, ls or clear)`]
}
