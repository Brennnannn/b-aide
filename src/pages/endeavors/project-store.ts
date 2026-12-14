import { useEffect, useSyncExternalStore } from 'react'
import { applyNavMove, type NavMove } from '@ui'
import type { DraftEntry, LayoutEntry, ProjectEndeavors, RootSummary } from '../../../shared/api-types'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'

/**
 * A project's sidebar as the app holds it (planning/language.md, Folders): the layout from
 * `b-aide/_layout`, every root (with its pill), and this machine's drafts, read from the local
 * API and refetched when it says the project changed. Moves, renames and deletions apply at once
 * here and are saved behind; a root the layout doesn't list shows at the top level.
 */

export type SidebarEntry = LayoutEntry | DraftEntry

type ProjectState = {
  data: ProjectEndeavors | null
  error: string | null
  /** The folder last clicked: where + Folder and + Endeavor put what they make. */
  selected: string | null
  /** The folder whose name is being edited in place. */
  renaming: string | null
}

/**
 * Drafts change here first and are saved behind (after 300ms). `drafts` is the latest local list,
 * `changed` counts its changes and `saved` how many of those the API has. A load that started
 * before the last change was saved, or that a change overtook, keeps the local list, so a slow load
 * (a project's first) can't drop a draft made while it ran.
 */
type Store = { state: ProjectState; listeners: Set<() => void>; loading: boolean; again: boolean; drafts: DraftEntry[] | null; changed: number; saved: number }
const stores = new Map<string, Store>()

function storeFor(dir: string): Store {
  let store = stores.get(dir)
  if (!store) {
    store = { state: { data: null, error: null, selected: null, renaming: null }, listeners: new Set(), loading: false, again: false, drafts: null, changed: 0, saved: 0 }
    stores.set(dir, store)
  }
  return store
}

function set(dir: string, next: Partial<ProjectState>) {
  const store = storeFor(dir)
  store.state = { ...store.state, ...next }
  store.listeners.forEach((listener) => listener())
}

async function load(dir: string) {
  const store = storeFor(dir)
  // A change while loading reloads once it's done, so the last change is never missed
  if (store.loading) return void (store.again = true)
  store.loading = true
  store.again = false
  try {
    // The API's drafts are current only if every change was saved before this load began and none came during it
    const changedAtStart = store.changed
    const savedAtStart = store.saved === store.changed
    const data = await api.endeavors(dir)
    const current = savedAtStart && store.changed === changedAtStart
    set(dir, { data: !current && store.drafts ? { ...data, drafts: store.drafts } : data, error: null })
  } catch (error) {
    set(dir, { error: error instanceof Error ? error.message : String(error) })
  } finally {
    store.loading = false
    if (store.again) void load(dir)
  }
}

/** The sidebar's flat list: the layout's folders and roots, roots it doesn't list, then drafts. */
export function sidebarEntries(data: ProjectEndeavors): SidebarEntry[] {
  const roots = new Set(data.roots.map((r) => r.id))
  const folders = new Set(data.layout.filter((e) => e.kind === 'folder').map((e) => e.id))
  const listed = data.layout.filter((e) => e.kind === 'folder' || roots.has(e.id)).map((e) => (e.parent && !folders.has(e.parent) ? { ...e, parent: null } : e))
  const listedIds = new Set(listed.map((e) => e.id))
  const missing: LayoutEntry[] = data.roots.filter((r) => !listedIds.has(r.id)).map((r) => ({ id: r.id, parent: null, kind: 'endeavor' }))
  const drafts = data.drafts.map((d) => (d.parent && !folders.has(d.parent) ? { ...d, parent: null } : d))
  return [...missing, ...listed, ...drafts]
}

const hex = () => Math.floor(Math.random() * 0x100000).toString(16).padStart(5, '0')

const draftTimers = new Map<string, ReturnType<typeof setTimeout>>()

/** Saves a changed sidebar: the layout to its branch, drafts to this machine's state. */
function commit(dir: string, entries: SidebarEntry[], { layout = true, drafts = true } = {}) {
  const data = storeFor(dir).state.data
  if (!data) return
  const nextLayout = entries.filter((e): e is LayoutEntry => e.kind !== 'draft')
  const nextDrafts = entries.filter((e): e is DraftEntry => e.kind === 'draft')
  set(dir, { data: { ...data, layout: nextLayout, drafts: nextDrafts } })
  if (layout) void api.saveLayout(dir, nextLayout).catch((error: unknown) => set(dir, { error: String(error) }))
  if (drafts) {
    const store = storeFor(dir)
    const change = ++store.changed
    store.drafts = nextDrafts
    clearTimeout(draftTimers.get(dir))
    draftTimers.set(
      dir,
      setTimeout(
        () =>
          void api
            .saveDrafts(dir, nextDrafts)
            .catch(() => {})
            .finally(() => {
              store.saved = Math.max(store.saved, change)
            }),
        300,
      ),
    )
  }
}

/** What the sidebar can do, for one project. */
export function projectActions(dir: string) {
  const entries = () => {
    const data = storeFor(dir).state.data
    return data ? sidebarEntries(data) : []
  }
  return {
    reload: () => load(dir),
    move: (move: NavMove) => commit(dir, applyNavMove(entries(), move)),
    select: (folder: string | null) => set(dir, { selected: folder }),
    startRename: (folder: string) => set(dir, { renaming: folder }),
    /** Ends a rename: a new name, or `null` to keep the old one. */
    rename: (folder: string, name: string | null) => {
      set(dir, { renaming: null })
      if (name) commit(dir, entries().map((e) => (e.id === folder && e.kind === 'folder' ? { ...e, name } : e)), { drafts: false })
    },
    /** + Folder: "New folder" in the selected folder, with its name ready to edit. */
    addFolder: () => {
      const id = `folder-${hex()}`
      commit(dir, [...entries(), { id, parent: storeFor(dir).state.selected, kind: 'folder', name: 'New folder' }], { drafts: false })
      set(dir, { renaming: id })
    },
    /** + Endeavor: a draft in the selected folder. Returns its ID, to open it; `null` before the project has loaded. */
    addDraft: (pipeline: string) => {
      if (!storeFor(dir).state.data) return null
      const id = `new-${hex()}`
      commit(dir, [...entries(), { id, parent: storeFor(dir).state.selected, kind: 'draft', title: '', pipeline }], { layout: false })
      return id
    },
    /** Deletes a folder; what was in it moves up to its parent, in its place. */
    deleteFolder: (id: string) => {
      const all = entries()
      const folder = all.find((e) => e.id === id)
      if (folder?.kind !== 'folder') return
      const children = all.filter((e) => e.parent === id).map((e) => ({ ...e, parent: folder.parent }))
      const rest = all.filter((e) => e.parent !== id)
      const at = rest.indexOf(folder)
      const state = storeFor(dir).state
      set(dir, { selected: state.selected === id ? null : state.selected, renaming: state.renaming === id ? null : state.renaming })
      commit(dir, [...rest.slice(0, at), ...children, ...rest.slice(at + 1)])
    },
    deleteDraft: (id: string) => commit(dir, entries().filter((e) => e.id !== id), { layout: false }),
    editDraft: (id: string, edit: Partial<Pick<DraftEntry, 'title' | 'pipeline'>>) =>
      commit(dir, entries().map((e) => (e.id === id && e.kind === 'draft' ? { ...e, ...edit } : e)), { layout: false }),
    /** Sending a draft's first message creates the root; resolves with its ID. */
    create: async (id: string, message: string, pipeline?: string) => {
      const found = entries().find((e): e is DraftEntry => e.id === id && e.kind === 'draft')
      if (!found) throw new Error('That draft is gone.')
      // A pipeline just copied in from your library is the one it starts with
      const draft = pipeline ? { ...found, pipeline } : found
      const { id: root } = await api.createRoot(dir, draft, message)
      // A draft save still waiting would bring the draft back: save the others without it now
      const store = storeFor(dir)
      if (store.drafts && store.saved !== store.changed) {
        clearTimeout(draftTimers.get(dir))
        const change = ++store.changed
        store.drafts = store.drafts.filter((d) => d.id !== id)
        await api.saveDrafts(dir, store.drafts).catch(() => {})
        store.saved = change
      }
      await load(dir)
      return root
    },
  }
}

/** A project's sidebar data and UI state, refetched whenever the API says the project changed. */
export function useProjectEndeavors(dir: string) {
  const store = storeFor(dir)
  const state = useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener)
      return () => void store.listeners.delete(listener)
    },
    () => store.state,
  )
  useEffect(() => {
    void load(dir)
  }, [dir])
  useAppEvents((event) => {
    // Your library's changes reach New endeavor's list of its pipelines
    if (event.type === 'library' || (event.type !== 'rules' && event.project === dir)) void load(dir)
  })
  return state
}

/** A root's sidebar summary, when the project's data is loaded. */
export function findRoot(dir: string, id: string): RootSummary | undefined {
  return storeFor(dir).state.data?.roots.find((r) => r.id === id)
}
