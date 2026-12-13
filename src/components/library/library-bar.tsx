import { Library } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@ui'
import type { CopyResult, LibraryLink } from '../../../shared/api-types'
import { useStatus } from '../../lib/status-context'
import { CopyDialog, type CopyTarget } from './copy-dialog'

/**
 * The library line on a pipe's or pipeline's page (chunk 12). On a project's: where the copy came
 * from and whether either side moved since, with **Update from library** and **Save to my
 * library**. On your library's: **Add to a project**. Each opens the copy dialog.
 */
export function LibraryBar({ kind, id, project, library, link, disabled, onDone }: { kind: 'pipeline' | 'pipe'; id: string; project: string; library: boolean; link: LibraryLink | null; disabled?: boolean; onDone?: (text: string, result: CopyResult) => void }) {
  const { status } = useStatus()
  const [target, setTarget] = useState<CopyTarget | null>(null)
  const [into, setInto] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const projects = status?.projects ?? []
  const pick = into || projects[0]?.dir || ''
  const done = (result: CopyResult) => {
    const where = target?.direction === 'to-library' ? 'your library' : (projects.find((p) => p.dir === target?.project)?.name ?? 'the project')
    const commits = [result.libraryCommit && `library ${result.libraryCommit.slice(0, 7)}`, result.projectCommit && `project ${result.projectCommit.slice(0, 7)}`].filter(Boolean).join(', ')
    const text = commits ? `Copied into ${where} as ${result.id} (${commits}).` : `Nothing to copy: ${where} already has it as it is.`
    setNotice(text)
    onDone?.(text, result)
  }

  return (
    <div className="flex flex-row flex-wrap items-center gap-2 rounded-lg border border-trim px-3 py-2 text-sm">
      <Library className="h-4 w-4 shrink-0 text-text-muted" />
      {library ? (
        <>
          <span className="text-text-muted">In your library. Copy it into a project:</span>
          <select value={pick} onChange={(e) => setInto(e.target.value)} className="rounded-md border border-trim bg-background px-2 py-1 text-sm" aria-label="Project">
            {projects.map((p) => (
              <option key={p.dir} value={p.dir}>
                {p.name}
              </option>
            ))}
          </select>
          <Button onClick={() => setTarget({ direction: 'to-project', project: pick, kind, id })} disabled={disabled || !pick} className="text-sm">
            Add to project
          </Button>
        </>
      ) : (
        <>
          <span className="text-text-muted">
            {link ? (
              <>
                Copied from your library’s <code>{link.library}</code> at <code>{link.version}</code>.
                {!link.exists && ' Your library doesn’t have it any more.'}
                {link.newer && <span className="text-warning"> Your library has a newer {kind === 'pipe' ? 'version' : 'version of this pipeline'}.</span>}
                {link.changedHere && ' Changed here since.'}
              </>
            ) : (
              'Not in your library.'
            )}
          </span>
          <span className="ml-auto flex flex-row gap-2">
            {link?.exists && (
              <Button onClick={() => setTarget({ direction: 'to-project', project, kind, id: link.library })} disabled={disabled} className="text-sm" title={disabled ? 'Save or discard your changes first' : undefined}>
                Update from library
              </Button>
            )}
            <Button onClick={() => setTarget({ direction: 'to-library', project, kind, id })} disabled={disabled} className="text-sm" title={disabled ? 'Save or discard your changes first' : undefined}>
              Save to my library
            </Button>
          </span>
        </>
      )}
      {notice && <p className="basis-full text-xs text-success">{notice}</p>}
      <CopyDialog target={target} onClose={() => setTarget(null)} onDone={done} />
    </div>
  )
}
