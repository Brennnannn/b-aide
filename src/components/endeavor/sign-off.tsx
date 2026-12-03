import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, CircleDashed, FileDiff, GitMerge, Loader2, MessageSquare, ScrollText, ShieldAlert, Square, Wrench, XCircle } from 'lucide-react'
import { Disclosure } from '@ui'
import type { Carried } from '../../../shared/api-types'
import { carriedText } from './procedure'
import { formatElapsed, useNow } from './run-states'

/**
 * What the sign-off page shows (planning/agents.md, Publish: the sign-off page). Everything in
 * it is computed by code from git, the rules and the endeavor's files; no agent writes any of it.
 */
export type SignOff = {
  /** The root's summary, shown first. */
  summary: string
  /** Its publish kind (a publish rule, picked when the root was made) and that rule's steps, which run straight after the merge. */
  publish: { kind: string; description: string; steps: PublishStep[] }
  /** Everything on `complete` that no finished procedure has carried yet, which this procedure would ship too. */
  alsoShips: Carried[]
  /** Why Sign off can't be pressed right now, in one line; `null` when it can. */
  blocked: string | null
  checks: SignOffCheck[]
  /** What merging `complete` in brought (other sign-offs, rule changes): not this endeavor's, but checked with it. */
  tangential: { kind: 'sign-off' | 'rule change'; title: string; commit: string }[]
  /** Tasks with something to look at: edits outside their files, an escalation, or a fix task from preparing. */
  worthReviewing: SignOffTask[]
  /** Completed Plans: the design tree, flattened in order, each node with its depth under the root (0). */
  built: { id: string; title: string; summary: string; depth: number }[]
  /** Changes under `b-aide/`, listed apart from code. */
  designFiles: FileChange[]
  /** Deliverables: the whole change against `complete`, a file at a time. */
  deliverables: (FileChange & { diff: string })[]
}

export type PublishStep = { kind: 'run' | 'confirm'; text: string }

export type FileChange = { path: string; added: number; removed: number }

export type SignOffCheck = {
  rule: string
  status: 'passed' | 'failed' | 'overridden' | 'running' | 'waiting'
  /** Finished: how long it took. */
  seconds?: number
  /** Running: when it started (ms since the epoch), so its time counts up. */
  startedAt?: number
  /** Overridden: where you granted it and why. */
  override?: { task: string; reason: string }
  /** Failed or overridden: the last lines of its output. */
  output?: string
  /** Failed: the fix task it became. */
  fixTask?: { id: string; status: 'running' | 'escalated' }
}

export type SignOffTask = {
  id: string
  subject: string
  /** The task's committed Dialogue. */
  dialogueLink: string
  /** A fix task made while preparing sign-off, rather than one from the build plan. */
  fix?: boolean
  /** Files it changed outside its `files`. */
  outside?: string[]
  /** An escalation and what came of it. */
  escalation?: { outcome: 'guidance' | 'override' | 'rule change'; note: string }
}

type SignOffBodyProps = {
  signOff: SignOff
  /** Where a node of the design tree links (its Answer is on its page). */
  nodeLink: (id: string) => string
  /** Fix instead, on an overridden failure. */
  onFixInstead: (rule: string) => void
  /** Stop on a running check: it fails with its output so far, and becomes a fix task like any failure. */
  onStopCheck?: (rule: string) => void
}

/**
 * The sign-off page, as the body of the root endeavor's card: what pressing Sign off does, then
 * what's worth reviewing, the Completed Plans and the Deliverables, all collapsed, and the checks
 * (with the tangential changes they ran alongside) last, never hidden. Sign off is the card's action and Request fix its message
 * box, so the body holds only what to judge, plus Fix instead on an overridden failure.
 */
export function SignOffBody({ signOff, nodeLink, onFixInstead, onStopCheck = () => {} }: SignOffBodyProps) {
  const { deliverables, worthReviewing } = signOff
  const totals = deliverables.reduce((sum, f) => ({ added: sum.added + f.added, removed: sum.removed + f.removed }), { added: 0, removed: 0 })

  return (
    <div className="flex flex-col gap-5 pb-2">
      <WhatPressingDoes signOff={signOff} />

      <div className="flex flex-col gap-2">
        {worthReviewing.length > 0 && (
          <Disclosure title={<SectionTitle label="Worth reviewing" count={`${worthReviewing.length}`} flag />}>
            <ul className="flex flex-col divide-y divide-trim">
              {worthReviewing.map((task) => (
                <ReviewRow key={task.id} task={task} />
              ))}
            </ul>
          </Disclosure>
        )}
        <Disclosure title={<SectionTitle label="Completed Plans" count={`${signOff.built.length} nodes`} />}>
          <DesignTree built={signOff.built} designFiles={signOff.designFiles} nodeLink={nodeLink} />
        </Disclosure>
        <Disclosure title={<SectionTitle label="Deliverables" count={<ChangeCount added={totals.added} removed={totals.removed} files={deliverables.length} />} />}>
          <ul className="flex flex-col gap-1">
            {deliverables.map((file) => (
              <li key={file.path}>
                <FileDisclosure file={file} />
              </li>
            ))}
          </ul>
        </Disclosure>
      </div>

      <div className="flex flex-col gap-2">
        <Checks checks={signOff.checks} onFixInstead={onFixInstead} onStopCheck={onStopCheck} />
        <Tangential changes={signOff.tangential} />
      </div>
    </div>
  )
}

/** What merging complete in brought, in one line under the checks: not this endeavor's changes, but checked with them. */
function Tangential({ changes }: { changes: SignOff['tangential'] }) {
  if (!changes.length) return null
  return (
    <p className="flex flex-row items-start gap-2 text-xs text-text-muted">
      <GitMerge className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        <span className="font-medium">Checked with tangential changes:</span>{' '}
        {changes.map((c, i) => (
          <span key={c.commit}>
            {i > 0 && '; '}
            {c.kind === 'rule change' && <ScrollText className="mr-0.5 inline h-3 w-3 align-[-1px]" />}
            {c.title} <code className="font-mono">{c.commit}</code>
          </span>
        ))}
      </span>
    </p>
  )
}

/**
 * 1. The summary, why Sign off is unavailable, then the procedure it starts as one list: the merge
 * into complete (B-aide's, always first), then the kind's steps. Then the also-ships warning.
 */
function WhatPressingDoes({ signOff }: { signOff: SignOff }) {
  const { publish, alsoShips, blocked } = signOff
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">{signOff.summary}</p>

      {blocked && (
        <p className="flex flex-row items-center gap-2 rounded-md bg-hover-1 px-3 py-2 text-sm">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" />
          {blocked}
        </p>
      )}

      <Disclosure
        title={
          <span className="font-normal">
            <span className="font-medium">Sign off</span> publishes as{' '}
            <span className="font-medium">{publish.kind}</span>
            <span className="text-text-muted"> · {publish.description}</span>
          </span>
        }
      >
        <ol className="flex flex-col gap-1 pl-1">
          <ProcedureStep n={1}>
            <span className="flex flex-row items-baseline gap-2">
              <span>Merge into complete</span>
              <span className="text-xs text-text-muted">B-aide · local</span>
            </span>
          </ProcedureStep>
          {publish.steps.map((step, i) => (
            <ProcedureStep key={i} n={i + 2}>
              {step.kind === 'run' ? <code className="font-mono text-xs">{step.text}</code> : <span>Confirm: {step.text}</span>}
            </ProcedureStep>
          ))}
        </ol>
        {!publish.steps.length && <p className="text-xs text-text-muted">{publish.kind} has no steps, so nothing ships yet.</p>}
      </Disclosure>

      {alsoShips.length > 0 && (
        <p className="flex flex-row items-start gap-2 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <span className="font-medium">Also ships:</span> {alsoShips.map(carriedText).join('; ')}
          </span>
        </p>
      )}
    </div>
  )
}

function ProcedureStep({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex flex-row items-baseline gap-2 text-sm">
      <span className="w-4 shrink-0 text-right text-xs text-text-muted">{n}.</span>
      {children}
    </li>
  )
}

const CHECK_ICONS = {
  passed: <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />,
  failed: <XCircle className="h-4 w-4 shrink-0 text-error" />,
  overridden: <ShieldAlert className="h-4 w-4 shrink-0 text-warning" />,
  running: <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" />,
  waiting: <CircleDashed className="h-4 w-4 shrink-0 text-text-muted" />,
}

/**
 * 2. Every review command from the clean run. All passed collapses to one line. A running one
 * counts up and has Stop (checks have no time limit, so only you can end one): it fails with its
 * output so far and becomes a fix task, as a failure while preparing does.
 */
function Checks({ checks, onFixInstead, onStopCheck }: { checks: SignOffCheck[]; onFixInstead: (rule: string) => void; onStopCheck: (rule: string) => void }) {
  const now = useNow()
  if (checks.every((c) => c.status === 'passed')) {
    return (
      <p className="flex flex-row items-center gap-2 text-sm">
        {CHECK_ICONS.passed}
        All {checks.length} checks passed on the merged result
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium">Checks</h3>
      <ul className="flex flex-col gap-1.5">
        {checks.map((check) => (
          <li key={check.rule} className="flex flex-col gap-1.5">
            <div className="flex flex-row items-center gap-2 text-sm">
              {CHECK_ICONS[check.status]}
              <span className="font-mono text-xs">{check.rule}</span>
              <span className="ml-auto text-xs text-text-muted tabular-nums">
                {check.status === 'waiting'
                  ? 'waiting'
                  : check.status === 'running' && check.startedAt !== undefined
                    ? formatElapsed((now - check.startedAt) / 1000)
                    : check.seconds !== undefined && formatElapsed(check.seconds)}
              </span>
              {check.status === 'running' && (
                <button
                  type="button"
                  onClick={() => onStopCheck(check.rule)}
                  title={`Stop ${check.rule}: it fails with its output so far and becomes a fix task`}
                  className="flex flex-row items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-text-muted hover:bg-hover-1 hover:text-text transition-colors"
                >
                  <Square className="h-3 w-3" />
                  Stop
                </button>
              )}
            </div>
            {check.status === 'failed' && check.output && <div className="pl-6"><Output text={check.output} /></div>}
            {check.status === 'failed' && check.fixTask && (
              <p className="flex flex-row items-center gap-1.5 pl-6 text-xs text-text-muted">
                <Wrench className="h-3.5 w-3.5" />
                Became fix task <code className="font-mono">{check.fixTask.id}</code>, {check.fixTask.status}
              </p>
            )}
            {check.status === 'overridden' && check.override && (
              <div className="flex flex-col gap-1.5 pl-6">
                <p className="text-xs">
                  Overridden in {check.override.task}: <span className="italic">"{check.override.reason}"</span>. It doesn't block Sign off; the output shows whether it fails for that reason.
                </p>
                {check.output && <Output text={check.output} />}
                <button type="button" onClick={() => onFixInstead(check.rule)} className="self-start text-xs font-medium hover:underline underline-offset-4">
                  Fix instead
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Completed Plans: the design tree, each node with its summary and a link to it (its Answer), then the b-aide/ changes. */
function DesignTree({ built, designFiles, nodeLink }: { built: SignOff['built']; designFiles: FileChange[]; nodeLink: (id: string) => string }) {
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1.5">
        {built.map((node) => (
          <li key={node.id} style={{ paddingLeft: `${node.depth * 1.25}rem` }} className="flex flex-col">
            <Link to={node.id ? nodeLink(node.id) : '#'} viewTransition className="self-start text-sm font-medium hover:underline underline-offset-4">
              {node.title}
            </Link>
            <span className="text-xs text-text-muted">{node.summary}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-text-muted">Design changes (b-aide/)</span>
        <FileList files={designFiles} />
      </div>
    </div>
  )
}

/** A task worth reviewing: what it is, why it's flagged, and its Dialogue. */
function ReviewRow({ task }: { task: SignOffTask }) {
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <div className="flex flex-row flex-wrap items-center gap-x-2 gap-y-1">
        {task.fix && <Wrench className="h-3.5 w-3.5 text-text-muted" aria-label="Fix task" />}
        <span className="text-sm font-medium">{task.subject}</span>
        <code className="font-mono text-xs text-text-muted">{task.id}</code>
        <Link to={task.dialogueLink} className="ml-auto inline-flex items-center gap-1 text-xs text-text-muted hover:text-text hover:underline underline-offset-2">
          <MessageSquare className="h-3 w-3" />
          Dialogue
        </Link>
      </div>
      {task.fix && <Flag>Fix task from preparing sign-off.</Flag>}
      {task.outside?.length ? (
        <Flag>
          Edited outside its files: <span className="font-mono">{task.outside.join(', ')}</span>
        </Flag>
      ) : null}
      {task.escalation && (
        <Flag>
          Escalated, resolved by {task.escalation.outcome}: {task.escalation.note}.
        </Flag>
      )}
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

function FileList({ files }: { files: FileChange[] }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {files.map((file) => (
        <li key={file.path} className="flex flex-row items-center gap-2 font-mono text-xs">
          <FileDiff className="h-3.5 w-3.5 shrink-0 text-text-muted" />
          <span className="min-w-0 flex-1 truncate">{file.path}</span>
          <span className="text-success">+{file.added}</span>
          <span className="text-error">−{file.removed}</span>
        </li>
      ))}
    </ul>
  )
}

function FileDisclosure({ file }: { file: FileChange & { diff: string } }) {
  return (
    <Disclosure
      title={
        <span className="flex flex-1 flex-row items-center gap-2 font-mono text-xs font-normal">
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
          const tone = line.startsWith('@@')
            ? 'text-text-muted bg-hover-1'
            : line.startsWith('+')
              ? 'bg-success/10'
              : line.startsWith('-')
                ? 'bg-error/10'
                : ''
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

/** A check's last lines of output. */
function Output({ text }: { text: string }) {
  return <pre className="max-h-40 overflow-auto rounded-md border border-trim bg-background px-3 py-2 font-mono text-xs leading-5 text-text-muted">{text}</pre>
}
