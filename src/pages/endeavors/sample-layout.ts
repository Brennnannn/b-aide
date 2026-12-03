import { useSyncExternalStore } from 'react'
import { applyNavMove, type NavMove } from '@ui'
import type { LayoutEntry } from '../../../shared/api-types'

// TEMPORARY: the project's sidebar layout, held in memory until it's read from and written to
// `layout.json` on the project's `b-aide/layout` branch. Reloading the app resets it.

/**
 * A new root before its first message: not on disk yet, so it has no slug. Kept in B-aide's own
 * state on this machine (it isn't in `layout.json`), and listed where it was made.
 */
export type DraftEntry = { id: string; parent: string | null; kind: 'draft'; title: string; publish: string }

export type SidebarEntry = LayoutEntry | DraftEntry

type LayoutState = {
  entries: SidebarEntry[]
  /** The folder last clicked: where + Folder and + Endeavor put what they make. */
  selected: string | null
  /** The folder whose name is being edited in place. */
  renaming: string | null
  /** A new root's first message, shown as its first turn once it's created. */
  firstMessages: Record<string, string>
}

let state: LayoutState = {
  entries: [
    { id: 'folder-1a7c2', parent: null, kind: 'folder', name: 'Payments' },
    { id: 'checkout', parent: 'folder-1a7c2', kind: 'endeavor' },
    { id: 'gift-cards', parent: 'folder-1a7c2', kind: 'endeavor' },
    { id: 'folder-5e0b9', parent: null, kind: 'folder', name: 'Growth' },
    { id: 'onboarding', parent: 'folder-5e0b9', kind: 'endeavor' },
    { id: 'folder-c3d41', parent: 'folder-5e0b9', kind: 'folder', name: 'Experiments' },
    { id: 'search', parent: 'folder-c3d41', kind: 'endeavor' },
    { id: 'dark-mode', parent: null, kind: 'endeavor' },
  ],
  selected: null,
  renaming: null,
  firstMessages: {},
}

const listeners = new Set<() => void>()
const set = (next: Partial<LayoutState>) => {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const hex = () => Math.floor(Math.random() * 0x100000).toString(16).padStart(5, '0')

/** Puts a new entry at the end of the selected folder, or of the top level when none is. */
const add = (entry: SidebarEntry) => set({ entries: [...state.entries, entry] })

/** Lowercase words joined by hyphens, made unique among the project's roots: the root's slug. */
function slugFor(title: string) {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'endeavor'
  const taken = new Set(state.entries.map((entry) => entry.id))
  let slug = base
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
  return slug
}

export const sampleLayout = {
  move: (move: NavMove) => set({ entries: applyNavMove(state.entries, move) }),
  select: (folder: string | null) => set({ selected: folder }),
  startRename: (folder: string) => set({ renaming: folder }),
  /** Ends a rename: a new name, or `null` to keep the old one. */
  rename: (folder: string, name: string | null) =>
    set({
      renaming: null,
      entries: state.entries.map((entry) => (entry.id === folder && entry.kind === 'folder' && name ? { ...entry, name } : entry)),
    }),
  /** + Folder: "New folder" in the selected folder, with its name ready to edit. */
  addFolder: () => {
    const id = `folder-${hex()}`
    add({ id, parent: state.selected, kind: 'folder', name: 'New folder' })
    set({ renaming: id })
  },
  /** + Endeavor: a draft in the selected folder. Returns its id, to open it. */
  addDraft: (publish: string) => {
    const id = `new-${hex()}`
    add({ id, parent: state.selected, kind: 'draft', title: '', publish })
    return id
  },
  /**
   * Deletes a folder. What was in it moves up to the folder's parent, in its place and in its
   * order; anything deeper keeps its own folders.
   */
  deleteFolder: (id: string) => {
    const folder = state.entries.find((entry) => entry.id === id)
    if (folder?.kind !== 'folder') return
    const children = state.entries.filter((entry) => entry.parent === id).map((entry) => ({ ...entry, parent: folder.parent }))
    const rest = state.entries.filter((entry) => entry.parent !== id)
    const at = rest.indexOf(folder)
    set({
      entries: [...rest.slice(0, at), ...children, ...rest.slice(at + 1)],
      selected: state.selected === id ? null : state.selected,
      renaming: state.renaming === id ? null : state.renaming,
    })
  },
  /** Throws a draft away: nothing was made on disk, so it just goes. */
  deleteDraft: (id: string) => set({ entries: state.entries.filter((entry) => entry.id !== id) }),
  editDraft: (id: string, edit: Partial<Pick<DraftEntry, 'title' | 'publish'>>) =>
    set({ entries: state.entries.map((entry) => (entry.id === id && entry.kind === 'draft' ? { ...entry, ...edit } : entry)) }),
  /**
   * Sending the first message creates the root: it gets its slug from the title (never renamed
   * after, since every file name starts with it), and takes the draft's place. Returns the slug.
   */
  create: (id: string, message: string) => {
    const draft = state.entries.find((entry) => entry.id === id)
    if (draft?.kind !== 'draft') return null
    const slug = slugFor(draft.title)
    set({
      entries: state.entries.map((entry) => (entry.id === id ? { id: slug, parent: entry.parent, kind: 'endeavor' } : entry)),
      firstMessages: { ...state.firstMessages, [slug]: message },
    })
    return slug
  },
}

/** The sidebar layout, re-rendering on every change. */
export function useSampleLayout() {
  return useSyncExternalStore(subscribe, () => state)
}
