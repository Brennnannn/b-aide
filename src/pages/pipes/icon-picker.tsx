import { Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@ui'
import { cleanIcon, LUCIDE_CDN } from '../../../shared/icon-svg'
import { PipeIcon } from '../../components/pipe-icon'

let tagsCache: Promise<Record<string, string[]>> | null = null
/** lucide's own list of icons and their tags, fetched once from the CDN. */
const loadTags = () =>
  (tagsCache ??= fetch(`${LUCIDE_CDN}/tags.json`).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json() as Promise<Record<string, string[]>>
  }).catch((error: unknown) => {
    tagsCache = null
    throw error
  }))

/**
 * A pipe's colour and icon (decided 2026-12-09): a plain colour picker, and a search over
 * lucide-static's `tags.json` previewing each icon from the CDN. The chosen SVG goes into the
 * form, and Save writes it as `icon.svg` beside `pipe.md`, so it works offline after. Offline,
 * the search says so; a saved icon still shows.
 */
export function LookFields({ color, icon, kind, onColor, onIcon, disabled }: { color: string; icon: string; kind: 'agent' | 'mechanical' | 'sign-off'; onColor: (c: string) => void; onIcon: (svg: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-row flex-wrap items-end gap-6">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Colour</span>
          <span className="flex flex-row items-center gap-2">
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#888888'} onChange={(e) => onColor(e.target.value)} disabled={disabled} className="h-9 w-14 cursor-pointer rounded border border-trim bg-background" />
            {color ? (
              <Button onClick={() => onColor('')} disabled={disabled} className="gap-1 text-xs">
                <X className="h-3.5 w-3.5" />
                No colour
              </Button>
            ) : (
              <span className="text-xs text-text-muted">None</span>
            )}
          </span>
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">Icon</span>
          <span className="flex flex-row items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded border border-trim">
              <PipeIcon icon={icon} color={color || null} kind={kind} className="h-5 w-5" />
            </span>
            <Button onClick={() => setOpen((o) => !o)} disabled={disabled} className="text-xs">
              {open ? 'Close' : icon ? 'Change icon' : 'Choose icon'}
            </Button>
            {icon && (
              <Button onClick={() => onIcon('')} disabled={disabled} className="gap-1 text-xs">
                <X className="h-3.5 w-3.5" />
                No icon
              </Button>
            )}
          </span>
        </div>
      </div>
      {open && !disabled && (
        <IconSearch
          color={color}
          onPick={(svg) => {
            onIcon(svg)
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}

function IconSearch({ color, onPick }: { color: string; onPick: (svg: string) => void }) {
  const [tags, setTags] = useState<Record<string, string[]> | null>(null)
  const [offline, setOffline] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    loadTags()
      .then(setTags)
      .catch(() => setOffline(true))
  }, [])
  const needle = query.trim().toLowerCase()
  const names = tags ? Object.keys(tags).filter((name) => !needle || name.includes(needle) || tags[name]!.some((t) => t.toLowerCase().includes(needle))).slice(0, 60) : []

  const pick = (name: string) => {
    setError(null)
    fetch(`${LUCIDE_CDN}/icons/${name}.svg`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((text) => {
        const svg = cleanIcon(text)
        if (!svg) throw new Error('it isn’t a plain SVG')
        onPick(svg)
      })
      .catch((err: unknown) => setError(`Couldn’t fetch ${name}: ${err instanceof Error ? err.message : String(err)}`))
  }

  if (offline) return <p className="text-sm text-text-muted">Icon search needs the internet: it reads lucide’s list from its CDN. A saved icon still shows offline.</p>
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-trim p-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted h-4 w-4" />
        <input
          type="search"
          autoFocus
          placeholder={tags ? `Search ${Object.keys(tags).length} icons…` : 'Loading icons…'}
          className="w-full pl-9 pr-3 py-2 border border-trim rounded-lg focus:outline-none focus:ring-1 focus:ring-primary bg-background text-text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {error && <p className="text-sm text-error">{error}</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1 max-h-64 overflow-y-auto">
        {names.map((name) => (
          <button key={name} type="button" onClick={() => pick(name)} title={name} className="flex flex-col items-center gap-1 rounded-md p-2 text-[10px] text-text-muted hover:bg-hover-1 hover:text-text">
            <span
              className="h-6 w-6"
              style={{
                backgroundColor: color || 'currentColor',
                mask: `url(${LUCIDE_CDN}/icons/${name}.svg) center / contain no-repeat`,
                WebkitMask: `url(${LUCIDE_CDN}/icons/${name}.svg) center / contain no-repeat`,
              }}
            />
            <span className="w-full truncate text-center">{name}</span>
          </button>
        ))}
        {tags && names.length === 0 && <p className="col-span-full text-sm text-text-muted">No icon matches “{query.trim()}”.</p>}
      </div>
    </div>
  )
}
