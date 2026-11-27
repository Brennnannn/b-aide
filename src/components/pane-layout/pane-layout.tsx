import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'

/**
 * How the work area splits:
 * - `main-side`: the main pane across two thirds, a side pane across the last third (a node and
 *   its children). Something can take over the side pane for a while (`useSidePane`).
 * - `two-pane`: two equal panes (soon: a node beside the editor / artifact viewer).
 * Both stack below `lg`.
 */
export type PaneLayoutMode = 'main-side' | 'two-pane'

/**
 * The work area beside a page's sidebar, split into a left and a right pane.
 *
 * In `main-side`, the side pane shows `right` unless something has taken it over with
 * `useSidePane().show(...)` (the notification history, for one). Then it shows that under a
 * header with its title and an X, which hands the pane back to `right`.
 *
 * @example
 * ```tsx
 * <PaneLayout mode="main-side" left={<Endeavor mode="full" ... />} right={children.map(...)} />
 * <PaneLayout mode="two-pane" left={<Endeavor mode="full" ... />} right={<ArtifactViewer ... />} />
 * ```
 */
export function PaneLayout({ mode, left, right }: { mode: PaneLayoutMode; left: ReactNode; right?: ReactNode }) {
  const { current, close, registerHost } = useSidePaneContext()
  const takesOver = mode === 'main-side'

  // While a main-side layout is mounted, takeovers show in its side pane, so none is needed in place of the page
  useEffect(() => (takesOver ? registerHost() : undefined), [takesOver, registerHost])

  const split = mode === 'main-side' ? ['lg:basis-2/3', 'lg:basis-1/3'] : ['lg:basis-1/2', 'lg:basis-1/2']
  const takeover = takesOver ? current : null

  return (
    <div className="flex flex-col lg:flex-row gap-4 h-full min-h-0 p-4">
      <div className={`${split[0]} min-w-0 min-h-[24rem] lg:min-h-0 flex-1 lg:flex-none`}>{left}</div>
      {takeover ? (
        <div className={`${split[1]} min-w-0 min-h-0 flex flex-col`}>
          <TakeoverPanel takeover={takeover} onClose={close} />
        </div>
      ) : (
        <div className={`${split[1]} min-w-0 flex flex-col gap-3 lg:overflow-y-auto`}>{right}</div>
      )}
    </div>
  )
}

/** Something shown in place of a side pane's own content. */
export type SideTakeover = {
  /** Names it, so its owner can tell whether it's the one showing. */
  id: string
  title: string
  /** Buttons in the header, left of the X. */
  actions?: ReactNode
  content: ReactNode
}

type SidePaneContextValue = {
  current: SideTakeover | null
  /** Takes over the side pane (on a page without one, the page gives way to an empty main-side layout). */
  show: (takeover: SideTakeover) => void
  /** Hands the side pane back. */
  close: () => void
  /** For `PaneLayout`: marks a side pane as on screen. Returns the unregister. */
  registerHost: () => () => void
  /** The page has given way to an empty main-side layout (`PageOrStandalone`). */
  standalone: boolean
  leaveStandalone: () => void
}

const SidePaneContext = createContext<SidePaneContextValue | null>(null)

function useSidePaneContext() {
  const ctx = useContext(SidePaneContext)
  if (!ctx) throw new Error('PaneLayout and useSidePane must be used inside SidePaneProvider')
  return ctx
}

/** Show something in the side pane in place of its own content, and hand it back. */
export function useSidePane() {
  const { current, show, close } = useSidePaneContext()
  return { current, show, close }
}

/**
 * Holds what's taken over the side pane. When something takes it over on a page with no side
 * pane on screen, the page gives way to an empty `main-side` layout (`standalone`) so there's
 * one to take over: its main pane is empty, and closing the takeover leaves both panes empty
 * until you go somewhere. Escape closes a takeover.
 */
export function SidePaneProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<SideTakeover | null>(null)
  const [standalone, setStandalone] = useState(false)
  const hosts = useRef(0)

  const close = useCallback(() => setCurrent(null), [])
  const show = useCallback((takeover: SideTakeover) => {
    setCurrent(takeover)
    if (hosts.current === 0) setStandalone(true)
  }, [])
  const leaveStandalone = useCallback(() => setStandalone(false), [])
  const registerHost = useCallback(() => {
    hosts.current += 1
    return () => void (hosts.current -= 1)
  }, [])

  useEffect(() => {
    if (!current) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [current, close])

  const value = useMemo(
    () => ({ current, show, close, registerHost, standalone, leaveStandalone }),
    [current, show, close, registerHost, standalone, leaveStandalone],
  )

  return <SidePaneContext.Provider value={value}>{children}</SidePaneContext.Provider>
}

/**
 * Where a page goes in the app shell: the page, or, while a takeover has no side pane to show in
 * (`standalone`), an empty `main-side` layout in its place. Going to another page ends it.
 */
export function PageOrStandalone({ page, pathname }: { page: ReactNode; pathname: string }) {
  const { standalone, leaveStandalone } = useSidePaneContext()

  // Any navigation (clicking a history entry, the nav) hands back to the page
  const first = useRef(pathname)
  useEffect(() => {
    if (pathname !== first.current) leaveStandalone()
    first.current = pathname
  }, [pathname, leaveStandalone])

  return standalone ? <PaneLayout mode="main-side" left={null} /> : page
}

/** The takeover's header (title, its actions, the X) over its content, scrolling. */
function TakeoverPanel({ takeover, onClose }: { takeover: SideTakeover; onClose: () => void }) {
  return (
    <section aria-label={takeover.title} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-trim bg-background">
      <div className="flex flex-row items-center justify-between gap-2 border-b border-trim px-4 py-2">
        <h2 className="text-sm font-semibold">{takeover.title}</h2>
        <div className="flex flex-row items-center gap-1">
          {takeover.actions}
          <button type="button" onClick={onClose} title="Close" className="-mr-1 rounded-md p-1 text-text-muted hover:bg-hover-1 hover:text-text transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{takeover.content}</div>
    </section>
  )
}
