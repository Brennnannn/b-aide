import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import type { AppEvent } from '../shared/api-types'

/**
 * Tells the app something changed, so it refetches (Server-Sent Events on `/api/events`). Events
 * carry only what changed, never the data itself.
 */
const bus = new EventEmitter()
bus.setMaxListeners(0)

export function emit(event: AppEvent) {
  bus.emit('event', event)
}

/** Holds a response open as an event stream until the client goes. */
export function streamEvents(res: ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  res.write(': connected\n\n')
  const send = (event: AppEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`)
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
  bus.on('event', send)
  res.on('close', () => {
    clearInterval(ping)
    bus.off('event', send)
  })
}
