import { useEffect, useRef } from 'react'
import type { AppEvent } from '../../shared/api-types'

/**
 * The local API's change stream (`/api/events`): one EventSource for the whole app, shared by
 * every hook that refetches when its data changes. It reconnects on its own after a drop.
 */
const listeners = new Set<(event: AppEvent) => void>()
let source: EventSource | null = null

function connect() {
  if (source) return
  source = new EventSource('/api/events')
  source.onmessage = (message) => {
    let event: AppEvent
    try {
      event = JSON.parse(message.data as string) as AppEvent
    } catch {
      return
    }
    listeners.forEach((listener) => listener(event))
  }
}

/** Calls `handler` for every event the API sends while the component is mounted. */
export function useAppEvents(handler: (event: AppEvent) => void) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    connect()
    const listener = (event: AppEvent) => ref.current(event)
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }, [])
}
