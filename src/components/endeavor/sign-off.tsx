import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, FileDiff as FileIcon, GitMerge, Wrench } from 'lucide-react'
import { Disclosure } from '@ui'
import type { Carried, FileDiff, ProcedureStep, SignOffReport } from '../../../shared/api-types'
import { RuleSteps } from './rule-steps'

/**
 * Sign-off's report (planning/pipeline-build.md, chunk 8, decided 2026-12-10), the body of the
 * root's card while Sign-off prepares or waits: generic for any work a pipeline does, and written
 * by code, never by an agent. What Sign off does first (the merge, the pipes after it, and what
 * else on `complete` goes out with them), then the tree, what each pipe did, and the changes, all
 * collapsed; the checks last, never hidden. Sign off is the card's action; Decline sends it back.
 */
type SignOffReportViewProps = {
  report: SignOffReport
  /** Sign-off's checks as they ran: its mechanical rules' steps. */
  checks?: { rules: { name: string; steps: ProcedureStep[]; overridden?: string }[]; notMatched: string[] }
  nodeLink: (id: string) => string
  onStopCheck: () => void
}

export function SignOffReportView({ report, checks, nodeLink, onStopCheck }: SignOffReportViewProps) {
  const totals = report.changes.reduce((sum, f) => ({ added: sum.added + f.added, removed: sum.removed + f.removed }), { added: 0, removed: 0 })
  const flagged = report.pipes.some((p) => p.approvals.some((a) => a.fix || a.overrides.length))
  return (
    <div className="flex flex-col gap-5 pb-2">
      <WhatSignOffDoes report={report} />
      {report.agentSummary && (
        <div className="flex flex-col gap-1 rounded-lg border border-trim p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">Sign-off’s review</div>
          <p className="whitespace-pre-wrap text-sm">{report.agentSummary}</p>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Disclosure title={<SectionTitle label="The tree" count={`${report.tree.length} node${report.tree.length === 1 ? '' : 's'}`} />}>
          <ul className="flex flex-col gap-1.5">
            {report.tree.map((node) => (
              <li key={node.id} style={{ paddingLeft: `${node.depth * 1.25}rem` }} className="flex flex-col">
                <Link to={nodeLink(node.id)} viewTransition className="self-start text-sm font-medium underline-offset-4 hover:underline">
                  {node.title}
                </Link>
                <span className="text-xs text-text-muted">{node.summary}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
        <Disclosure title={<SectionTitle label="What each pipe did" count={`${report.pipes.reduce((n, p) => n + p.approvals.length, 0)} approvals`} flag={flagged} />}>
          <div className="flex flex-col gap-3">
            {report.pipes.map((p) => (
              <div key={p.pipe} className="flex flex-col gap-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">{p.name}</span>
                <ul className="flex flex-col divide-y divide-trim">
                  {p.approvals.map((a) => (
                    <li key={a.commit} className="flex flex-col gap-1 py-1.5">
                      <div className="flex flex-row flex-wrap items-center gap-x-2">
                        {a.fix && <Wrench className="h-3.5 w-3.5 text-text-muted" aria-label="A fix" />}
                        <span className="text-sm font-medium">{a.subject}</span>
                        <code className="ml-auto font-mono text-xs text-text-muted">{a.commit.slice(0, 7)}</code>
                      </div>
                      {a.summary && <p className="whitespace-pre-wrap text-xs text-text-muted">{a.summary}</p>}
                      {a.fix && <Flag>A fix: it names no node, so it made nothing stale.</Flag>}
                      {a.overrides.map((o) => (
                        <Flag key={o}>Overridden: {o}</Flag>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Disclosure>
        <Disclosure title={<SectionTitle label="Changes" count={<ChangeCount added={totals.added} removed={totals.removed} files={report.changes.length} />} />}>
          <ul className="flex flex-col gap-1">
            {report.changes.map((file) => (
              <li key={file.path}>
                <FileDisclosure file={file} />
              </li>
            ))}
            {report.changes.length === 0 && <li className="text-sm text-text-muted">No changes outside b-aide/.</li>}
          </ul>
          {report.designChanges.length > 0 && (
            <div className="flex flex-col gap-1 pt-3">
              <span className="text-xs font-medium text-text-muted">The tree’s own files (b-aide/)</span>
              <ul className="flex flex-col gap-1">
                {report.designChanges.map((file) => (
                  <li key={file.path}>
                    <FileDisclosure file={file} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Disclosure>
      </div>
      <div className="flex flex-col gap-2">
        {report.problems.map((p) => (
          <Flag key={p}>{p}</Flag>
        ))}
        {checks && <RuleSteps rules={checks.rules} notMatched={checks.notMatched} at="sign-off" pipeName="Sign-off" onStop={onStopCheck} />}
        {report.tangential.length > 0 && (
          <p className="text-xs text-text-muted">
            Checked together with what merging complete in brought: {report.tangential.map((t) => `${t.title} (${t.commit.slice(0, 7)})`).join('; ')}.
          </p>
        )}
      </div>
    </div>
  )
}

/** What pressing Sign off does: the merge, then each pipe after it, and what else on complete goes out with them; or why it can't be pressed yet. */
function WhatSignOffDoes({ report }: { report: SignOffReport }) {
  return (
    <div className="flex flex-col gap-2">
      {report.summary && <p className="text-sm">{report.summary}</p>}
      {report.blocked && (
        <p className="flex flex-row items-center gap-1.5 text-sm text-text-muted">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {report.blocked}
        </p>
      )}
      <Disclosure title={<SectionTitle label="What Sign off does" count={report.after.length ? `then ${report.after.map((a) => a.name).join(', ')}` : 'the merge, and nothing after'} />}>
        <ol className="flex flex-col gap-2">
          <Step n={1}>
            <span className="flex flex-row items-start gap-1.5">
              <GitMerge className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" />
              <span>
              Merge into complete, one merge commit (B-aide’s){report.prepared ? `, from ${report.prepared.endeavor.slice(0, 7)} on ${report.prepared.complete.slice(0, 7)}` : ''}.</span>
            </span>
          </Step>
          {report.after.map((a, i) => (
            <Step key={a.pipe} n={i + 2}>
              <div className="flex flex-col gap-1">
                <span>{`${a.name}${a.kind === 'agent' ? ' (an agent)' : ''}, ${a.starts === 'automatically' ? 'straight after' : 'on your Start'}${a.steps.length ? ':' : '.'}`}</span>
                {a.steps.length > 0 && (
                  <ul className="flex flex-col gap-0.5 pl-3 font-mono text-xs text-text-muted">
                    {a.steps.map((st, j) => (
                      <li key={j}>{st.kind === 'confirm' ? `confirm: ${st.text}` : st.text}</li>
                    ))}
                  </ul>
                )}
                {a.alsoShips.length > 0 && (
                  <Flag>
                    Also goes out with it ({a.lastRun ? `on complete since ${a.name} last finished` : `${a.name} hasn’t finished on this project before`}): {a.alsoShips.map(carriedText).join('; ')}.
                  </Flag>
                )}
              </div>
            </Step>
          ))}
        </ol>
      </Disclosure>
    </div>
  )
}

const carriedText = (c: Carried) => `${c.kind === 'endeavor' ? 'signed off: ' : c.kind === 'rule change' ? 'rule change: ' : ''}${c.title}`

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex flex-row gap-2 text-sm">
      <span className="w-4 shrink-0 text-right text-text-muted">{n}.</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
}

function Flag({ children }: { children: ReactNode }) {
  return (
    <p className="flex flex-row items-start gap-1.5 text-xs text-warning">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  )
}

function SectionTitle({ label, count, flag }: { label: string; count: ReactNode; flag?: boolean }) {
  return (
    <span className="flex flex-1 flex-row items-center gap-2">
      {label}
      {flag && <AlertTriangle className="h-3.5 w-3.5 text-warning" aria-label="Has flags" />}
      <span className="ml-auto text-xs font-normal text-text-muted">{count}</span>
    </span>
  )
}

function ChangeCount({ added, removed, files }: { added: number; removed: number; files: number }) {
  return (
    <span className="text-xs font-normal text-text-muted">
      {files} file{files === 1 ? '' : 's'} <span className="text-success">+{added}</span> <span className="text-error">−{removed}</span>
    </span>
  )
}

function FileDisclosure({ file }: { file: FileDiff }) {
  return (
    <Disclosure
      title={
        <span className="flex flex-1 flex-row items-center gap-2 font-mono text-xs font-normal">
          <FileIcon className="h-3.5 w-3.5 shrink-0 text-text-muted" />
          <span className="min-w-0 flex-1 truncate">{file.path}</span>
          <span className="text-success">+{file.added}</span>
          <span className="text-error">−{file.removed}</span>
        </span>
      }
    >
      <Diff text={file.diff} />
    </Disclosure>
  )
}

/** A unified diff, its added and removed lines tinted. */
export function Diff({ text }: { text: string }) {
  return (
    <pre className="overflow-x-auto rounded-md border border-trim bg-background py-1 font-mono text-xs leading-5">
      {/* As wide as the longest line, so each line's tint runs the whole way when scrolled sideways */}
      <div className="w-max min-w-full">
        {text.split('\n').map((line, i) => {
          const tone = line.startsWith('@@') ? 'text-text-muted bg-hover-1' : line.startsWith('+') ? 'bg-success/10' : line.startsWith('-') ? 'bg-error/10' : ''
          return (
            <div key={i} className={`px-3 ${tone}`}>
              {line || ' '}
            </div>
          )
        })}
      </div>
    </pre>
  )
}
