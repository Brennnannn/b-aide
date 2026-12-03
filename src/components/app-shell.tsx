import { useState } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ListTodo, Settings, SlidersHorizontal } from 'lucide-react'
import { navLink } from '@ui'
import { OuterNav } from './nav/outer-nav'
import { NavCenterTargetContext } from './nav/nav-center'
import { NotificationTray, NotificationsProvider } from './notifications/notifications'
import { PageOrStandalone, SidePaneProvider } from './pane-layout/pane-layout'
import { useSampleNotifications } from '../lib/sample-notifications'
import { useKeybind } from '../lib/settings-context'
import { useStatus } from '../lib/status-context'
import { TerminalPanel } from './terminal/terminal-panel'

const mainNav = [
  navLink({ link: '/endeavors', label: 'Endeavors', icon: <ListTodo /> }),
  navLink({ link: '/rules', label: 'Rules', icon: <SlidersHorizontal /> }),
  navLink({ link: '/settings', label: 'Settings', icon: <Settings /> }),
]

/**
 * The outermost layout every page renders inside: the nav bar (which is also the window's
 * title bar, see `OuterNav`), then the route. Until setup is complete (Claude CLI signed in,
 * project folder chosen) every route redirects to /setup. Once it is, `/` opens Endeavors.
 * The notification tray floats over every page (`NotificationTray`), and the terminal panel
 * (`TerminalPanel`) sits under the work area, pulled up from the bottom edge or with Ctrl+`. Pages split their work
 * area with `PaneLayout`, whose side pane things like the notification history can take over.
 *
 * The nav bar's center slot belongs to the current page: pages fill it with `<NavCenter>`.
 */
export function AppShell() {
  const { status } = useStatus()
  const { pathname } = useLocation()
  const [centerEl, setCenterEl] = useState<HTMLElement | null>(null)

  if (status && !status.ready && pathname !== '/setup') return <Navigate to="/setup" replace />

  return (
    <NavCenterTargetContext.Provider value={centerEl}>
      <NotificationsProvider>
        <SidePaneProvider>
          <PageKeybinds />
          <SampleNotifications />
          <div className="flex flex-col h-full w-full overflow-hidden bg-background text-text">
            <OuterNav
              navItems={[mainNav]}
              center={<div ref={setCenterEl} className="flex items-center gap-2 min-w-0" />}
              className="border-b border-trim"
            />
            <main className="flex-1 min-h-0 overflow-y-auto">
              <PageOrStandalone page={<Outlet />} pathname={pathname} />
            </main>
            {status?.ready && <TerminalPanel />}
          </div>
          <NotificationTray />
        </SidePaneProvider>
      </NotificationsProvider>
    </NavCenterTargetContext.Provider>
  )
}

/** TEMPORARY: sample notifications in the tray and history (src/lib/sample-notifications.ts). */
function SampleNotifications() {
  useSampleNotifications()
  return null
}

/** The keybinds that open a page (Settings > Keybinds). */
function PageKeybinds() {
  const navigate = useNavigate()
  useKeybind('endeavors', () => navigate('/endeavors'))
  useKeybind('rules', () => navigate('/rules'))
  useKeybind('settings', () => navigate('/settings'))
  return null
}
