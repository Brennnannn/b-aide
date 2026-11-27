import { useEffect } from 'react'
import type { ProjectRef } from '../../shared/api-types'
import { useNotifications, type EndeavorNotification } from '../components/notifications/notifications'
import { endeavorPath } from './endeavor-path'
import { useStatus } from './status-context'

// TEMPORARY: sample notifications for designing the tray and its history, on the sample tree in
// src/pages/endeavors/sample-endeavor.tsx. Delete once notifications fire when a node moves to
// awaiting action.

/** One per kind of wait, on nodes of the sample tree. */
export function sampleNotifications(project: ProjectRef): EndeavorNotification[] {
  const link = (id: string) => endeavorPath(project, 'working', id)
  const crumbs = (...titles: string[]) => [project.name, ...titles]
  return [
    { id: 'checkout.4f1a2.0c93e', title: 'Webhook router', activity: { stage: 'reviewing', state: 'solved', acting: false }, summary: 'Review finished. Sign-off is ready.', breadcrumb: crumbs('Checkout', 'Stripe backend update'), link: link('checkout.4f1a2.0c93e') },
    { id: 'checkout.4f1a2', title: 'Stripe backend update', activity: { stage: 'dialogue', state: 'discussing', acting: false }, summary: 'Claude has a question about which API version to target.', breadcrumb: crumbs('Checkout'), link: link('checkout.4f1a2') },
    { id: 'checkout.4f1a2.b7d05.6c2f0', title: 'Refund dialog', activity: { stage: 'dialogue', state: 'discussing', acting: false }, summary: 'Claude replied. Your turn in the Dialogue.', breadcrumb: crumbs('Checkout', 'Stripe backend update', 'Refunds'), link: link('checkout.4f1a2.b7d05.6c2f0') },
    { id: 'checkout.4f1a2.b7d05', title: 'Refunds', activity: { stage: 'scoping', state: 'solved', acting: false }, summary: 'The build plan is ready for your approval.', breadcrumb: crumbs('Checkout', 'Stripe backend update'), link: link('checkout.4f1a2.b7d05') },
    { id: 'checkout.4f1a2.b7d05.3e9a1', title: 'Refund API', activity: { stage: 'building', state: 'solved', acting: false }, summary: 'The rule "no-direct-db" failed 3 times. Escalated to you.', breadcrumb: crumbs('Checkout', 'Stripe backend update', 'Refunds'), link: link('checkout.4f1a2.b7d05.3e9a1') },
    { id: 'checkout', title: 'Checkout', activity: { stage: 'publishing', state: 'built', acting: false }, summary: 'Publish is waiting on you to confirm the deploy to production.', breadcrumb: crumbs(), link: link('checkout') },
  ]
}

/** Sends them all, a quarter second apart, to see the tray stack and overflow. */
export function sendSampleNotifications(notify: (n: EndeavorNotification) => void, project: ProjectRef, count = 5) {
  sampleNotifications(project)
    .slice(0, count)
    .forEach((n, i) => setTimeout(() => notify(n), i * 250))
}

let seeded = false

/**
 * Once per app run, when a project is known: fills the history with the samples at various ages,
 * then sends three to the tray a moment after the app opens.
 */
export function useSampleNotifications() {
  const { notify, seedHistory } = useNotifications()
  const { status } = useStatus()
  const project = status?.projects[0]

  useEffect(() => {
    if (!project || seeded) return
    seeded = true
    const minutes = [3, 12, 40, 75, 180, 26 * 60]
    seedHistory(sampleNotifications(project).map((notification, i) => ({ notification, at: Date.now() - minutes[i]! * 60_000 })))
    setTimeout(() => sendSampleNotifications(notify, project, 3), 1500)
  }, [project, notify, seedHistory])
}
