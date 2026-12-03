import { createContext, useContext, useState, type DragEvent, type ReactNode } from 'react'
import { resolveNavDrop, type NavDropPlace, type NavItemData, type NavMove } from '@ui'

type Over = { id: string | null; place: NavDropPlace }

type NavDragCtx = {
  dragging: string | null
  over: Over | null
  /** Props for an item's row: draggable, and a drop target. Empty for an item with no `id`. */
  rowProps: (item: NavItemData) => Partial<React.HTMLAttributes<HTMLElement>> & { draggable?: boolean }
  /** Props for the list's empty space below the items: dropping there moves to the end of the top level. */
  endProps: Partial<React.HTMLAttributes<HTMLElement>>
}

const Ctx = createContext<NavDragCtx | null>(null)

/** The drag state of the nav around it, or `null` when that nav wasn't given `onMove`. */
export function useNavDrag() {
  return useContext(Ctx)
}

/** A row's drop place from where the pointer is: the middle half of a node means into it. */
function placeAt(e: DragEvent<HTMLElement>, isNode: boolean): NavDropPlace {
  const { top, height } = e.currentTarget.getBoundingClientRect()
  const y = (e.clientY - top) / height
  if (isNode) return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
  return y < 0.5 ? 'before' : 'after'
}

type NavDragProviderProps = {
  items: NavItemData[]
  /** Called once per drop that's allowed. Without it there's no provider, and nothing drags. */
  onMove: (move: NavMove) => void
  children: ReactNode
}

/**
 * Drag and drop for a nav tree, with the browser's own drag events (no library). Any item with
 * an `id` can be dragged; it drops before or after another item, into a node, or at the end of
 * the top level. A drop that would put a node inside itself isn't offered. The nav only reports
 * the move through `onMove`: the caller owns the tree and applies it (`applyNavMove` helps).
 *
 * TODO: a keyboard way to move items. There's none today, so moving needs a pointer. One way:
 * with a row focused, Alt+Up / Alt+Down moves it past its neighbour, Alt+Right puts it at the end
 * of the node above it, Alt+Left moves it out to just after its parent. Each is a `NavMove`
 * through the same `onMove` (resolved with `resolveNavDrop`), so callers change nothing, and an
 * `aria-live` line says where it landed ("Gift cards moved into Payments, 2 of 2").
 *
 * @example
 * ```tsx
 * <NavDragProvider items={navItems} onMove={(move) => setEntries((e) => applyNavMove(e, move))}>…</NavDragProvider>
 * ```
 */
export function NavDragProvider({ items, onMove, children }: NavDragProviderProps) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<Over | null>(null)

  const end = () => {
    setDragging(null)
    setOver(null)
  }

  const target = (id: string | null, place: NavDropPlace) => (dragging ? resolveNavDrop(items, dragging, id, place) : null)

  const drop = (e: DragEvent<HTMLElement>, id: string | null, place: NavDropPlace) => {
    e.preventDefault()
    e.stopPropagation()
    const move = target(id, place)
    end()
    if (move) onMove(move)
  }

  const rowProps: NavDragCtx['rowProps'] = (item) => {
    const id = item.id
    if (!id || item.rename?.editing) return {}
    const isNode = item.type === 'node'
    return {
      draggable: true,
      onDragStart: (e) => {
        e.stopPropagation()
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', item.label)
        setDragging(id)
      },
      onDragEnd: end,
      onDragOver: (e) => {
        if (!dragging) return
        const place = placeAt(e, isNode)
        if (!target(id, place)) return
        e.preventDefault()
        e.stopPropagation()
        if (over?.id !== id || over.place !== place) setOver({ id, place })
      },
      onDragLeave: (e) => {
        if (over?.id === id && !e.currentTarget.contains(e.relatedTarget as Node)) setOver(null)
      },
      onDrop: (e) => drop(e, id, placeAt(e, isNode)),
    }
  }

  const endProps: NavDragCtx['endProps'] = {
    onDragOver: (e) => {
      if (!dragging) return
      e.preventDefault()
      if (over?.id !== null) setOver({ id: null, place: 'after' })
    },
    onDrop: (e) => drop(e, null, 'after'),
  }

  return <Ctx.Provider value={{ dragging, over, rowProps, endProps }}>{children}</Ctx.Provider>
}
