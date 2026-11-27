import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, CircleDashed, FileDiff, GitMerge, Loader2, MessageSquare, ScrollText, ShieldAlert, Wrench, XCircle } from 'lucide-react'
import { Disclosure } from '@ui'

/**
 * What the sign-off page shows (planning/agents.md, Publish: the sign-off page). Everything in
 * it is computed by code from git, the rules and the endeavor's files; no agent writes any of it.
 */
export type SignOff = {
  /** The root's summary, shown first. */
  summary: string
  /** Its publish kind (a publish rule) and that rule's steps, which run straight after the merge; `null` for Ship later. */
  publish: { kind: string; description: string; steps: PublishStep[] } | null
  /** Endeavors signed off but not yet shipped, which this procedure would ship too. */
  alsoShips: { title: string; note?: string }[]
  /** Why Sign off can't be pressed right now, in one line; `null` when it can. */
  blocked: string | null
  checks: SignOffCheck[]
  /** The design tree, flattened in order, each node with its depth under the root (0). */
  built: { id: string; title: string; summary: string; depth: number }[]
  /** Changes under `b-aide/`, listed apart from code. */
  designFiles: FileChange[]
  tasks: SignOffTask[]
  /** The whole change against `complete`, a file at a time. */
  wholeChange: (FileChange & { diff: string })[]
  /** What merging `complete` in brought: sign-offs and rule changes. */
  cameIn: { kind: 'sign-off' | 'rule change'; title: string; commit: string }[]
}

export type PublishStep = { kind: 'run' | 'confirm'; text: string }

export type FileChange = { path: string; added: number; removed: number }

export type SignOffCheck = {
  rule: string
  kind: 'edit rule' | 'review command'
  status: 'passed' | 'failed' | 'overridden' | 'running' | 'waiting'
  /** Finished: how long it took. Running: how long so far. */
  seconds?: number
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
  files: FileChange[]
  diff: string
  /** A fix task made while preparing sign-off, rather than one from the build plan. */
  fix?: boolean
  /** Files it changed outside its `files`. */
  outside?: string[]
  /** An escalation and what came of it, linking the task's committed Dialogue. */
  escalation?: { outcome: 'guidance' | 'override' | 'rule change'; note: string; dialogueLink: string }
}

type SignOffBodyProps = {
  signOff: SignOff
  /** Where a node of the design tree links (its Answer is on its page). */
  nodeLink: (id: string) => string
  /** Fix instead, on an overridden failure. */
  onFixInstead: (rule: string) => void
}

/**
 * The sign-off page, as the body of the root endeavor's card: what pressing Sign off does, the
 * checks, then what was built, task by task, the whole change, and what came in from `complete`.
 * Sign off is the card's action and Request fix its message box, so the body holds only what to
 * judge, plus Fix instead on an overridden failure.
 */
export function SignOffBody({ signOff, nodeLink, onFixInstead }: SignOffBodyProps) {
  const { tasks, wholeChange } = signOff
  const totals = wholeChange.reduce((sum, f) => ({ added: sum.added + f.added, removed: sum.removed + f.removed }), { added: 0, removed: 0 })

  return (
    <div className="flex flex-col gap-5 pb-2">
      <WhatPressingDoes signOff={signOff} />
      <Checks checks={signOff.checks} onFixInstead={onFixInstead} />

      <div className="flex flex-col gap-2">
        <Disclosure title={<SectionTitle label="What was built" count={`${signOff.built.length} nodes`} />}>
          <DesignTree built={signOff.built} designFiles={signOff.designFiles} nodeLink={nodeLink} />
        </Disclosure>
        <Disclosure title={<SectionTitle label="Tasks" count={`${tasks.length}`} flag={tasks.some((t) => t.outside?.length || t.escalation)} />}>
          <ul className="flex flex-col divide-y divide-trim">
            {tasks.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </ul>
        </Disclosure>
        <Disclosure title={<SectionTitle label="The whole change" count={<ChangeCount added={totals.added} removed={totals.removed} files={wholeChange.length} />} />}>
          <ul className="flex flex-col gap-1">
            {wholeChange.map((file) => (
              <li key={file.path}>
                <FileDisclosure file={file} />
              </li>
            ))}
          </ul>
        </Disclosure>
        <Disclosure title={<SectionTitle label="What came in from complete" count={`${signOff.cameIn.length}`} />}>
          {signOff.cameIn.length ? (
            <ul className="flex flex-col gap-1.5">
              {signOff.cameIn.map((entry) => (
                <li key={entry.commit} className="flex flex-row items-center gap-2 text-sm">
                  {entry.kind === 'sign-off' ? <GitMerge className="h-4 w-4 shrink-0 text-text-muted" /> : <ScrollText className="h-4 w-4 shrink-0 text-text-muted" />}
                  <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                  <span className="text-xs text-text-muted">{entry.kind}</span>
                  <code className="font-mono text-xs text-text-muted">{entry.commit}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">Nothing: complete hasn't moved since this endeavor started.</p>
          )}
        </Disclosure>
      </div>
    </div>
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

      <div className="flex flex-col gap-1.5 rounded-lg border border-trim p-3">
        <p className="text-sm">
          <span className="font-medium">Sign off</span> runs{' '}
          {publish ? (
            <>
              <span className="font-medium">{publish.kind}</span>
              <span className="text-text-muted"> · {publish.description}</span>
            </>
          ) : (
            <span className="font-medium">Ship later</span>
          )}
        </p>
        <ol className="flex flex-col gap-1 pl-1">
          <ProcedureStep n={1}>
            <span className="flex flex-row items-baseline gap-2">
              <span>Merge into complete</span>
              <span className="text-xs text-text-muted">B-aide · nothing leaves your machine</span>
            </span>
          </ProcedureStep>
          {publish?.steps.map((step, i) => (
            <ProcedureStep key={i} n={i + 2}>
              {step.kind === 'run' ? <code className="font-mono text-xs">{step.text}</code> : <span>Waits for you: {step.text}</span>}
            </ProcedureStep>
          ))}
        </ol>
        {!publish && <p className="text-xs text-text-muted">Nothing ships yet: it waits under the project's Publish until a procedure pushes.</p>}
        {publish && !publish.steps.length && <p className="text-xs text-text-muted">{publish.kind} has no steps, so nothing ships yet.</p>}
      </div>

      {alsoShips.length > 0 && (
        <p className="flex flex-row items-start gap-2 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <span className="font-medium">Also ships:</span> {alsoShips.map((e) => (e.note ? `${e.title}, ${e.note}` : e.title)).join('; ')}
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

/** 2. Every edit rule and review command from the clean run. All passed collapses to one line. */
function Checks({ checks, onFixInstead }: { checks: SignOffCheck[]; onFixInstead: (rule: string) => void }) {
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
              <span className="text-xs text-text-muted">{check.kind}</span>
              <span className="ml-auto text-xs text-text-muted">
                {check.status === 'waiting' ? 'waiting' : check.seconds !== undefined && `${check.seconds}s`}
              </span>
            </div>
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

/** 3. The design tree, each node with its summary and a link to it (its Answer), then the b-aide/ changes. */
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

/** 4. One row per task (each is one commit): subject, files and diff, flagged for outside edits and escalations. */
function TaskRow({ task }: { task: SignOffTask }) {
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <div className="flex flex-row flex-wrap items-center gap-x-2 gap-y-1">
        {task.fix && <Wrench className="h-3.5 w-3.5 text-text-muted" aria-label="Fix task" />}
        <span className="text-sm font-medium">{task.subject}</span>
        <code className="font-mono text-xs text-text-muted">{task.id}</code>
        <span className="ml-auto">
          <ChangeCount added={task.files.reduce((n, f) => n + f.added, 0)} removed={task.files.reduce((n, f) => n + f.removed, 0)} files={task.files.length} />
        </span>
      </div>
      {task.outside?.length ? (
        <Flag>
          Edited outside its files: <span className="font-mono">{task.outside.join(', ')}</span>
        </Flag>
      ) : null}
      {task.escalation && (
        <Flag>
          Escalated, resolved by {task.escalation.outcome}: {task.escalation.note}.{' '}
          <Link to={task.escalation.dialogueLink} className="inline-flex items-center gap-1 underline underline-offset-2">
            <MessageSquare className="h-3 w-3" />
            Its Dialogue
          </Link>
        </Flag>
      )}
      <Disclosure title={<span className="text-xs font-normal">Files and diff</span>} className="border-none">
        <FileList files={task.files} />
        <Diff text={task.diff} />
      </Disclosure>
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
    </pre>
  )
}

/** A check's last lines of output. */
function Output({ text }: { text: string }) {
  return <pre className="max-h-40 overflow-auto rounded-md border border-trim bg-background px-3 py-2 font-mono text-xs leading-5 text-text-muted">{text}</pre>
}
