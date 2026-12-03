import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { formatDistanceToNowStrict } from 'date-fns'
import type { EndeavorActivity } from '../../../shared/api-types'
import { useKeybind, useSettings } from '../../lib/settings-context'
import { playNotificationSound } from '../../lib/notification-sound'
import { Endeavor } from '../endeavor/endeavor'
import { useSidePane } from '../pane-layout/pane-layout'

/**
 * A node that has moved to awaiting your action. That's the only reason B-aide notifies.
 * Each one shows as a card in the tray until it's dismissed, clicked through, or its 20 seconds
 * run out, and goes into the history (kept in memory for this run of the app only).
 */
export type EndeavorNotification = {
  /** The node's ID. Notifying for a node already showing replaces its card. */
  id: string
  title: string
  activity: EndeavorActivity
  /** What it's waiting for, in one sentence ("Claude replied. Your turn in the Dialogue."). */
  summary: string
  /** Where it lives, outermost first: the project, then each ancestor's title down to its parent. */
  breadcrumb: string[]
  /** Where clicking it goes: the node. */
  link: string
}

type NotificationsContextValue = {
  /** Shows a notification, as Settings > Notifications says (in-app, Windows, sound). */
  notify: (notification: EndeavorNotification) => void
  /** Takes a node's card out of the tray, e.g. once you've acted on the node elsewhere. It stays in the history. */
  dismiss: (id: string) => void
  /** TEMPORARY: puts past notifications straight into the history, for the sample data. */
  seedHistory: (entries: { notification: EndeavorNotification; at: number }[]) => void
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null)

export function useNotifications() {
  const ctx = useContext(NotificationsContext)
  if (!ctx) throw new Error('useNotifications must be used inside NotificationsProvider')
  return ctx
}

/** How long a card stays once it's among the visible three, while you're not hovering the tray and the window is visible. */
const LIFETIME_MS = 20_000
/** How long a card takes to leave before it's removed. */
const LEAVE_MS = 250
/** Collapsed: how far each card behind the front one peeks out above it. */
const PEEK_PX = 12
/** Expanded (hovered): the gap between cards, and between the last card and the buttons. */
const GAP_PX = 8
/** Expanded: the height of the Clear all / View history row under the cards. */
const FOOTER_PX = 28
/** Collapsed: how many cards show in the stack. The rest wait, hidden, with their 20 seconds not yet started. */
const VISIBLE = 3
/** The history keeps this many, newest first. */
const HISTORY_MAX = 100

type Toast = EndeavorNotification & {
  /** Unique per card, so a replaced node's new card animates in afresh. */
  key: number
  phase: 'entering' | 'shown' | 'leaving'
}

type HistoryEntry = EndeavorNotification & { key: number; at: number }

let nextKey = 0

type TrayState = {
  toasts: Toast[]
  history: HistoryEntry[]
  markShown: (key: number) => void
  clearAll: () => void
  clearHistory: () => void
}

const TrayContext = createContext<TrayState | null>(null)

function useTray() {
  const ctx = useContext(TrayContext)
  if (!ctx) throw new Error('The notification tray must be used inside NotificationsProvider')
  return ctx
}

/**
 * Holds the current notifications and the history. Inside the router, so a notification
 * (in-app or Windows) can open its node. `NotificationTray` renders the cards.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings()
  const navigate = useNavigate()
  const location = useLocation()
  const [toasts, setToasts] = useState<Toast[]>([])
  const [history, setHistory] = useState<HistoryEntry[]>([])

  const dismiss = useCallback((id: string) => {
    setToasts((all) => all.map((t) => (t.id === id && t.phase !== 'leaving' ? { ...t, phase: 'leaving' } : t)))
    setTimeout(() => setToasts((all) => all.filter((t) => !(t.id === id && t.phase === 'leaving'))), LEAVE_MS)
  }, [])

  const clearAll = useCallback(() => {
    setToasts((all) => all.map((t) => ({ ...t, phase: 'leaving' })))
    setTimeout(() => setToasts((all) => all.filter((t) => t.phase !== 'leaving')), LEAVE_MS)
  }, [])

  const markShown = useCallback((key: number) => setToasts((all) => all.map((t) => (t.key === key && t.phase === 'entering' ? { ...t, phase: 'shown' } : t))), [])
  const clearHistory = useCallback(() => setHistory([]), [])

  const seedHistory = useCallback((entries: { notification: EndeavorNotification; at: number }[]) => {
    const seeded = entries.map(({ notification, at }) => ({ ...notification, key: nextKey++, at }))
    setHistory((all) => [...all, ...seeded].sort((x, y) => y.at - x.at).slice(0, HISTORY_MAX))
  }, [])

  // Settings, navigate and location change identity; keep `notify` stable for callers' effects
  const latest = useRef({ settings, navigate, dismiss, pathname: location.pathname })
  latest.current = { settings, navigate, dismiss, pathname: location.pathname }

  const notify = useCallback((notification: EndeavorNotification) => {
    const { settings, navigate, dismiss, pathname } = latest.current
    const { inApp, os, sound } = settings.notify
    const key = nextKey++

    setHistory((all) => [{ ...notification, key, at: Date.now() }, ...all].slice(0, HISTORY_MAX))
    if (sound) playNotificationSound()

    // You're looking at the node already, and its page shows it's waiting on you
    if (decodeURIComponent(pathname) === decodeURIComponent(notification.link) && document.hasFocus()) return

    if (inApp) {
      const toast: Toast = { ...notification, key, phase: 'entering' }
      setToasts((all) => [...all.filter((t) => t.id !== notification.id), toast])
    }

    // Only when B-aide isn't in front: otherwise the in-app card already shows it
    if (os && typeof Notification !== 'undefined' && !document.hasFocus()) {
      const show = () => {
        const native = new Notification(notification.title, { body: `${notification.breadcrumb.join(' › ')}\n${notification.summary}`, silent: sound })
        native.onclick = () => {
          window.focus()
          navigate(notification.link)
          dismiss(notification.id)
        }
      }
      if (Notification.permission === 'granted') show()
      else if (Notification.permission === 'default') void Notification.requestPermission().then((p) => p === 'granted' && show())
    }
  }, [])

  const api = useMemo(() => ({ notify, dismiss, seedHistory }), [notify, dismiss, seedHistory])
  const tray = useMemo(() => ({ toasts, history, markShown, clearAll, clearHistory }), [toasts, history, markShown, clearAll, clearHistory])

  return (
    <NotificationsContext.Provider value={api}>
      <TrayContext.Provider value={tray}>{children}</TrayContext.Provider>
    </NotificationsContext.Provider>
  )
}

/** True while the window is hidden (minimised, or another app's in front of all of it). */
function useDocumentHidden() {
  const [hidden, setHidden] = useState(document.hidden)
  useEffect(() => {
    const onChange = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return hidden
}

/**
 * The tray, bottom right. Cards stack newest in front, each one behind peeking out above it and
 * a little smaller, three deep; any more wait hidden behind those. Only the visible three count
 * down their 20 seconds, so a waiting card starts its own once it moves up, and every card gets
 * its moment on screen. Hovering spreads every card into a column with Clear all and View history
 * under it, and pauses every card's 20 seconds (so does the window being hidden). View history
 * (or Ctrl+H) opens the history in the side pane; while it's open the tray hides, with every card
 * paused. Ctrl+H again closes it.
 * New cards slide up from below; dismissed and expired ones slide out to the right.
 */
export function NotificationTray() {
  const { toasts, markShown: onShown, clearAll: onClearAll } = useTray()
  const { dismiss: onDismiss } = useNotifications()
  const sidePane = useSidePane()
  const suspended = sidePane.current?.id === HISTORY_ID
  const onViewHistory = () => sidePane.show({ id: HISTORY_ID, title: 'Notifications', actions: <ClearHistoryButton />, content: <NotificationHistory /> })
  // Ctrl+H (Settings > Keybinds) opens the history, and closes it when it's open
  useKeybind('history', () => (suspended ? sidePane.close() : onViewHistory()))

  const [hovered, setHovered] = useState(false)
  const hidden = useDocumentHidden()
  const [heights, setHeights] = useState<Record<number, number>>({})

  const setHeight = useCallback((key: number, height: number) => setHeights((all) => (all[key] === height ? all : { ...all, [key]: height })), [])

  // Newest first; leaving cards keep their last spot while they slide out
  const ordered = [...toasts].reverse()
  const staying = ordered.filter((t) => t.phase !== 'leaving')
  if ((staying.length === 0 || suspended) && hovered) setHovered(false)

  const frontHeight = staying[0] ? (heights[staying[0].key] ?? 0) : 0
  const expanded = hovered && staying.length > 0

  // Each staying card's offset up from the bottom when expanded, above the buttons
  const offsets = new Map<number, number>()
  let y = FOOTER_PX + GAP_PX
  for (const t of staying) {
    offsets.set(t.key, y)
    y += (heights[t.key] ?? 0) + GAP_PX
  }
  const trayHeight = staying.length === 0 ? 0 : expanded ? y - GAP_PX : frontHeight + Math.min(staying.length - 1, VISIBLE - 1) * PEEK_PX

  return (
    <div
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      // Above the terminal panel when it's open (it sets --terminal-height)
      className="fixed bottom-[calc(1rem+var(--terminal-height,0px))] right-4 z-50 w-[22rem] max-w-[calc(100vw-2rem)] transition-[height] duration-300"
      style={{ height: trayHeight, pointerEvents: staying.length && !suspended ? 'auto' : 'none', visibility: suspended ? 'hidden' : undefined }}
    >
      {ordered.map((toast) => {
        const index = staying.indexOf(toast)
        return (
          <TrayCard
            key={toast.key}
            toast={toast}
            index={index}
            paused={hovered || hidden || suspended || index >= VISIBLE}
            expanded={expanded}
            expandedOffset={offsets.get(toast.key) ?? 0}
            height={heights[toast.key] ?? 0}
            frontHeight={frontHeight}
            depth={staying.length}
            onHeight={setHeight}
            onShown={onShown}
            onDismiss={onDismiss}
          />
        )
      })}
      <div
        className="absolute inset-x-0 bottom-0 flex flex-row items-center justify-end gap-1 transition-opacity duration-200"
        style={{ height: FOOTER_PX, opacity: expanded ? 1 : 0, pointerEvents: expanded ? 'auto' : 'none' }}
      >
        <TrayButton onClick={onClearAll}>Clear all</TrayButton>
        <TrayButton onClick={onViewHistory}>View history</TrayButton>
      </div>
    </div>
  )
}

function TrayButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md bg-surface px-2.5 py-1 text-xs font-medium text-text-muted shadow-md hover:bg-hover-1 hover:text-text transition-colors"
    >
      {children}
    </button>
  )
}

type TrayCardProps = {
  toast: Toast
  /** 0 for the front card; -1 while leaving. */
  index: number
  paused: boolean
  expanded: boolean
  expandedOffset: number
  /** Its own measured height. */
  height: number
  frontHeight: number
  depth: number
  onHeight: (key: number, height: number) => void
  onShown: (key: number) => void
  onDismiss: (id: string) => void
}

function TrayCard({ toast, index, paused, expanded, expandedOffset, height, frontHeight, depth, onHeight, onShown, onDismiss }: TrayCardProps) {
  const inner = useRef<HTMLDivElement>(null)

  // Measure the card's natural height (the inner box, which collapsing never clips)
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const observer = new ResizeObserver(() => onHeight(toast.key, el.offsetHeight))
    observer.observe(el)
    onHeight(toast.key, el.offsetHeight)
    return () => observer.disconnect()
  }, [toast.key, onHeight])

  // Enter on the next frame, so the browser paints the start position first
  useEffect(() => {
    if (toast.phase !== 'entering') return
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => onShown(toast.key)))
    return () => cancelAnimationFrame(frame)
  }, [toast.phase, toast.key, onShown])

  // Its 20 seconds, counting only while not paused
  const remaining = useRef(LIFETIME_MS)
  const leaving = toast.phase === 'leaving'
  useEffect(() => {
    if (paused || leaving) return
    const start = Date.now()
    const timer = setTimeout(() => onDismiss(toast.id), remaining.current)
    return () => {
      clearTimeout(timer)
      remaining.current -= Date.now() - start
    }
  }, [paused, leaving, toast.id, onDismiss])

  let style: CSSProperties = { height: height || undefined }
  if (leaving) {
    style = { ...style, transform: 'translateX(calc(100% + 2rem))', opacity: 0, zIndex: 0 }
  } else if (toast.phase === 'entering') {
    style = { ...style, transform: 'translateY(calc(100% + 1rem))', opacity: 0, zIndex: depth + 1 }
  } else if (expanded) {
    style = { ...style, transform: `translateY(-${expandedOffset}px)`, opacity: 1, zIndex: depth - index }
  } else {
    // Behind the front card: its height, shrunk and nudged up so just its top edge shows
    const behind = index > 0
    style = {
      transform: `translateY(-${Math.min(index, VISIBLE - 1) * PEEK_PX}px) scale(${1 - Math.min(index, VISIBLE) * 0.05})`,
      opacity: index < VISIBLE ? 1 : 0,
      zIndex: depth - index,
      height: (behind ? frontHeight : height) || undefined,
      pointerEvents: behind ? 'none' : undefined,
    }
  }

  return (
    <div
      className="absolute inset-x-0 bottom-0 origin-bottom overflow-hidden rounded-md transition-[transform,opacity,height] duration-[400ms] ease-[cubic-bezier(0.21,1.02,0.73,1)]"
      style={style}
    >
      {/* Absolute, so it keeps its natural height (and is measured by it) while a collapsed wrapper clips it to the front card's; its header is what peeks out */}
      <div ref={inner} className="absolute inset-x-0 top-0">
        <Endeavor
          mode="notification"
          title={toast.title}
          activity={toast.activity}
          summary={toast.summary}
          breadcrumb={toast.breadcrumb}
          link={toast.link}
          onOpen={() => onDismiss(toast.id)}
          onDismiss={() => onDismiss(toast.id)}
        />
      </div>
    </div>
  )
}

/** "just now", "4 minutes ago", re-worked every 30 seconds while shown. */
function useNow(intervalMs: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

function ago(at: number, now: number) {
  return now - at < 60_000 ? 'just now' : formatDistanceToNowStrict(at, { addSuffix: true })
}

/** The side pane takeover's ID for the history. */
const HISTORY_ID = 'notification-history'

function ClearHistoryButton() {
  const { history, clearHistory } = useTray()
  if (history.length === 0) return null
  return (
    <button type="button" onClick={clearHistory} className="rounded-md px-2 py-1 text-xs text-text-muted hover:bg-hover-1 hover:text-text transition-colors">
      Clear history
    </button>
  )
}

/**
 * Every notification this run of the app, newest first, shown in the side pane in place of a
 * node's children (on a page without a side pane, in an empty main-side layout in its place). In memory only: it's empty
 * again after a restart. Clicking one opens its node, and the history stays open.
 */
function NotificationHistory() {
  const { history } = useTray()
  const now = useNow(30_000)

  if (history.length === 0) return <p className="px-4 py-6 text-center text-sm text-text-muted">Nothing yet. Notifications from this session collect here.</p>

  return (
    <ul className="flex flex-col gap-2 p-2">
      {history.map((entry) => (
        <li key={entry.key}>
          <Endeavor
            mode="notification"
            title={entry.title}
            activity={entry.activity}
            summary={entry.summary}
            breadcrumb={entry.breadcrumb}
            link={entry.link}
            time={ago(entry.at, now)}
          />
        </li>
      ))}
    </ul>
  )
}
