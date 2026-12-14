import { useEffect, useState } from 'react'
import { Disclosure } from '@ui'
import type { ApprovalView as ApprovalData, FileDiff } from '../../../shared/api-types'
import { api } from '../../lib/api'
import { Actions } from '../actions'
import { Markdown } from '../markdown'
import { PROGRESS_COLORS } from './pipeline-strip'
import { Diff } from './sign-off'

/**
 * The approval view (planning/conceptual/pipeline.md, The sign-off page becomes sign-off's
 * artifact): one for every pipe approved by you. What the agent offers (its manifest), the commit
 * that would land with its diff, the same files against the pipe's previous accepted approval of
 * this unit, then Accept and Decline. Decline is your words to the agent, so it goes to the card's
 * message box (`onDecline` puts you there).
 */
export function ApprovalView({ project, id, offer, onAccept, onDecline, busy }: { project: string; id: string; offer: string | null; onAccept: () => void; onDecline: () => void; busy?: boolean }) {
  const [data, setData] = useState<ApprovalData | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api
      .approval(project, id)
      .then((next) => live && (setData(next), setError(null)))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)))
    return () => void (live = false)
  }, [project, id, offer])

  if (error) return <p className="text-sm text-error">{error}</p>
  if (!data) return null
  const total = (files: FileDiff[]) => ({ added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) })

  return (
    <section className="flex flex-col gap-3 rounded-lg border-2 p-3" style={{ borderColor: `${PROGRESS_COLORS['needs-work']}80` }} aria-label={`${data.pipeName} offers its approval`}>
      <div className="flex flex-row items-baseline justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">{data.pipeName} offers its approval</div>
        {data.pipeVersion && <span className="text-xs text-text-muted" title={`The version of ${data.pipeName}'s pipe this run was started with`}>pipe version {data.pipeVersion}</span>}
      </div>
      <Markdown text={data.summary || '(no summary)'} />

      <Disclosure title={<Heading label="What lands" files={data.changes} totals={total(data.changes)} />} defaultOpen={data.changes.length <= 3}>
        {data.commit === null ? (
          <p className="text-sm text-text-muted">Nothing changes: it’s already approved as it stands. Accepting closes the conversation and makes no commit.</p>
        ) : data.changes.length === 0 ? (
          <p className="text-sm text-text-muted">The commit changes no files.</p>
        ) : (
          <Files files={data.changes} />
        )}
      </Disclosure>

      <Disclosure title={<Heading label={`Since ${data.pipeName}’s last accepted`} files={data.previous?.changes ?? []} totals={total(data.previous?.changes ?? [])} />}>
        {!data.previous ? (
          <p className="text-sm text-text-muted">
            {data.pipeName} hasn’t approved {data.title} before: there’s nothing earlier to compare.
          </p>
        ) : data.previous.changes.length === 0 ? (
          <p className="text-sm text-text-muted">The same as last accepted ({data.previous.subject}).</p>
        ) : (
          <>
            <p className="text-xs text-text-muted">Against {data.previous.subject}, {new Date(data.previous.at).toLocaleString()}</p>
            <Files files={data.previous.changes} />
          </>
        )}
      </Disclosure>

      <Actions
        actions={[
          { label: busy ? `Accept ${data.pipeName}…` : `Accept ${data.pipeName}`, color: PROGRESS_COLORS.complete, onClick: onAccept },
          { label: 'Decline', color: 'var(--color-text-muted)', onClick: onDecline },
        ]}
      />
    </section>
  )
}

function Heading({ label, files, totals }: { label: string; files: FileDiff[]; totals: { added: number; removed: number } }) {
  return (
    <span className="flex flex-1 flex-row items-center gap-2 text-sm">
      {label}
      {files.length > 0 && (
        <span className="ml-auto text-xs font-normal text-text-muted">
          {files.length} file{files.length === 1 ? '' : 's'} <span className="text-success">+{totals.added}</span> <span className="text-error">−{totals.removed}</span>
        </span>
      )}
    </span>
  )
}

function Files({ files }: { files: FileDiff[] }) {
  return (
    <div className="flex flex-col gap-2">
      {files.map((file) => (
        <div key={file.path} className="flex flex-col gap-1">
          <div className="flex flex-row items-center gap-2 font-mono text-xs">
            <span className="min-w-0 flex-1 truncate">{file.path}</span>
            <span className="text-success">+{file.added}</span>
            <span className="text-error">−{file.removed}</span>
          </div>
          <Diff text={file.diff} />
        </div>
      ))}
    </div>
  )
}
