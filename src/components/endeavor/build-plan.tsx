import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, CircleDashed, Loader2, Square, XCircle } from 'lucide-react'
import { Disclosure } from '@ui'
import type { BuildPlan, PlanTask, PlanVersion, RuleSuggestion, TaskRun } from '../../../shared/api-types'
import { Actions, type ActionItem } from '../actions'
import { ReviewLog, openSuggestions } from './review-log'
import { CheckRunsView, RunFailureView, formatElapsed, useNow } from './run-states'

/**
 * What you can do to one task, from its own row (decided 2026-12-03: a build runs several tasks at
 * once, and each can need you on its own, so a task's actions sit by its problem, not on the card):
 * Stop a running task; Retry a failed or stopped one; Override or Change rule on an escalation;
 * Stop one running check; Accept or Dismiss a rule suggestion in its review log.
 */
export type TaskAction =
  | { kind: 'stop' }
  | { kind: 'retry' }
  | { kind: 'override' }
  | { kind: 'change-rule' }
  | { kind: 'stop-check'; rule: string }
  | { kind: 'suggestion'; suggestion: RuleSuggestion; answer: 'accept' | 'dismiss' }

type BuildPlanBodyProps = {
  plan: BuildPlan
  /** The link to a node, for each task's Builds. */
  nodeLink: (id: string) => string
  /** A task's own action, by its ID. */
  onTask?: (task: string, action: TaskAction) => void
  /** The rule page an accepted suggestion's change is open on. */
  suggestionLink?: (suggestion: RuleSuggestion) => string
}

/**
 * A build plan as the body of the endeavor's card (planning/agents.md, Scoping session: the plan
 * file), while it waits for Build plan and while it builds. Top to bottom: the Approach; the
 * latest revision round, open, when there is one and nothing is building yet; the Order; one
 * collapsed row per task, whose summary works as the file's table row (and, once building, carries
 * the task's status and time); then the older rounds, collapsed under Versions. Build plan and
 * the feedback box are the card's.
 *
 * @example
 * ```tsx
 * <BuildPlanBody plan={plan} nodeLink={(id) => endeavorPath(project, id)} />
 * ```
 */
export function BuildPlanBody({ plan, nodeLink, onTask = () => {}, suggestionLink = () => '/rules' }: BuildPlanBodyProps) {
  const building = plan.tasks.some((task) => task.run)
  const suggestions = plan.tasks.reduce((sum, task) => sum + openSuggestions(task.run?.reviews), 0)
  const latest = plan.versions.at(-1)
  const older = building ? plan.versions : plan.versions.slice(0, -1)

  return (
    <div className="flex flex-col gap-4 pb-2">
      <div className="flex flex-col gap-1">
        <p className="text-sm">
          <span className="font-medium">{building ? 'Building' : 'Build plan'}</span>
          <span className="text-text-muted">
            {' '}
            · {plan.tasks.length} task{plan.tasks.length === 1 ? '' : 's'}, {plan.tasks.reduce((sum, task) => sum + task.builds.length, 0)} nodes
            {building && <> · {plan.tasks.filter((task) => task.run?.status === 'merged').length} merged</>}
            {suggestions > 0 && (
              <span className="text-primary">
                {' '}
                · {suggestions} rule suggestion{suggestions === 1 ? '' : 's'}
              </span>
            )}
          </span>
        </p>
        <p className="text-sm">
          <span className="font-medium">Approach:</span> {plan.approach}
        </p>
      </div>

      {!building && latest && <Round version={latest} open />}

      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">Order</h3>
        <ul className="flex flex-col gap-0.5 pl-1">
          {plan.order.map((line) => (
            <li key={line} className="text-sm text-text-muted">
              {line}
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col">
        {plan.tasks.map((task) => (
          <TaskRow key={task.id} task={task} plan={plan} nodeLink={nodeLink} onTask={onTask} suggestionLink={suggestionLink} />
        ))}
      </div>

      {older.length > 0 && (
        <Disclosure title={`Versions (${older.length})`}>
          <div className="flex flex-col gap-4 px-3 pb-2">
            {older.map((version) => (
              <Round key={version.to} version={version} />
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  )
}

/** One revision round: what prompted it, the session's reply, then what changed. */
function Round({ version, open = false }: { version: PlanVersion; open?: boolean }) {
  return (
    <div className={`flex flex-col gap-1.5 text-sm ${open ? 'rounded-md border border-trim px-3 py-2' : ''}`}>
      <p className="text-xs font-medium text-text-muted">
        Version {version.from} → {version.to}
      </p>
      {version.feedback ? (
        <p>
          <span className="font-medium">You:</span> {version.feedback}
        </p>
      ) : (
        version.prompt && <p className="text-text-muted">{version.prompt}</p>
      )}
      {version.response && (
        <p>
          <span className="font-medium">Claude:</span> {version.response}
        </p>
      )}
      {version.changes.length > 0 && <p className="text-xs text-text-muted">Changes: {version.changes.join('; ')}</p>}
    </div>
  )
}

const RUN_ICONS: Record<TaskRun['status'], ReactNode> = {
  waiting: <CircleDashed className="h-4 w-4 shrink-0 text-text-muted" />,
  building: <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" />,
  checking: <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" />,
  merged: <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />,
  failed: <XCircle className="h-4 w-4 shrink-0 text-error" />,
  stopped: <Square className="h-4 w-4 shrink-0 text-error" />,
  escalated: <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />,
}

/** What a task's status reads as, on its row. */
function runText(run: TaskRun, now: number) {
  const since = run.startedAt !== undefined ? formatElapsed((now - run.startedAt) / 1000) : undefined
  switch (run.status) {
    case 'waiting':
      return run.waitingFor ? `waits for ${run.waitingFor}` : 'waiting'
    case 'building':
      return since ? `building · ${since}` : 'building'
    case 'checking':
      return 'running checks'
    case 'merged':
      return run.seconds !== undefined ? `merged · ${formatElapsed(run.seconds)}` : 'merged'
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped by you'
    case 'escalated':
      return 'escalated to you'
  }
}

type TaskRowProps = {
  task: PlanTask
  plan: BuildPlan
  nodeLink: (id: string) => string
  onTask: (task: string, action: TaskAction) => void
  suggestionLink: (suggestion: RuleSuggestion) => string
}

/**
 * A task as a collapsed row. Its summary: status (once building), the task's number and what it
 * builds, then its file count and rules, a "changed" tag if the latest round touched it, and its
 * status text. A task that needs you (failed, stopped, escalated) starts open. Once building, an
 * open task leads with its run and its own actions (Stop; Retry; Override or Change rule; Stop on
 * a check), then its review log, then folds its fields under "Plan entry". Rule suggestions
 * waiting in the review log are counted on the summary.
 */
function TaskRow({ task, plan, nodeLink, onTask, suggestionLink }: TaskRowProps) {
  const now = useNow()
  const { run } = task
  const others = plan.tasks.filter((other) => other.id !== task.id)
  const changed = task.changed?.length ? (task.changed.includes('added') ? 'new' : 'changed') : null
  const suggestions = openSuggestions(run?.reviews)

  const title = (
    <span className="flex min-w-0 flex-1 flex-row items-center gap-2 font-normal">
      {run && RUN_ICONS[run.status]}
      <span className="shrink-0 font-medium">Task {task.n}</span>
      <span className="min-w-0 truncate">{task.builds.map((node) => node.title).join(', ')}</span>
      <span className="shrink-0 text-xs text-text-muted">
        {task.files.length} file{task.files.length === 1 ? '' : 's'}
        {task.rules.length > 0 && <> · {task.rules.join(', ')}</>}
      </span>
      {changed && !run && (
        <span className="shrink-0 rounded-full border border-primary/60 px-1.5 text-[11px] text-primary" title={`Changed in the latest round: ${task.changed!.join(', ')}`}>
          {changed}
        </span>
      )}
      {suggestions > 0 && (
        <span className="shrink-0 rounded-full border border-primary/60 px-1.5 text-[11px] text-primary" title="Rule suggestions from its review wait on you">
          {suggestions} suggestion{suggestions === 1 ? '' : 's'}
        </span>
      )}
      {run && (
        <span className={`ml-auto shrink-0 text-xs tabular-nums ${run.status === 'failed' || run.status === 'stopped' ? 'text-error' : run.status === 'escalated' ? 'text-warning' : 'text-text-muted'}`}>
          {runText(run, now)}
        </span>
      )}
    </span>
  )

  return (
    <Disclosure title={title} defaultOpen={run?.status === 'failed' || run?.status === 'stopped' || run?.status === 'escalated'} className="border-b border-trim last:border-b-0">
      <div className="flex flex-col gap-3 px-3 pb-3 pl-9 text-sm">
        {run && <RunPart task={task} onTask={(action) => onTask(task.id, action)} />}
        {run?.reviews && run.reviews.length > 0 && (
          <ReviewLog rounds={run.reviews} onSuggestion={(suggestion, answer) => onTask(task.id, { kind: 'suggestion', suggestion, answer })} suggestionLink={suggestionLink} />
        )}
        {run ? (
          <Disclosure title={<span className="font-normal text-text-muted">Plan entry</span>} className="-ml-3">
            <div className="flex flex-col gap-3 px-3 pb-1">
              <TaskFields task={task} others={others} nodeLink={nodeLink} />
            </div>
          </Disclosure>
        ) : (
          <TaskFields task={task} others={others} nodeLink={nodeLink} />
        )}
      </div>
    </Disclosure>
  )
}

/** A task's entry, field by field, as the plan file has it. */
function TaskFields({ task, others, nodeLink }: { task: PlanTask; others: PlanTask[]; nodeLink: (id: string) => string }) {
  return (
    <>
      <Field label="Builds" changed={task.changed?.includes('builds')}>
        {task.builds.map((node, i) => (
          <span key={node.id}>
            {i > 0 && ', '}
            <Link to={nodeLink(node.id)} className="hover:underline underline-offset-2">
              {node.title}
            </Link>
          </span>
        ))}
      </Field>
      <Field label="Files" changed={task.changed?.includes('files')}>
        <span className="flex flex-col">
          {task.files.map((file) => (
            <code key={file} className="font-mono text-xs">
              {file}
            </code>
          ))}
        </span>
      </Field>
      <Field label="Rules" changed={task.changed?.includes('rules')}>
        {task.rules.join(', ') || <span className="text-text-muted">none</span>}
        {task.tools.length > 0 && <span className="text-text-muted"> · tools: {task.tools.join(', ')}</span>}
      </Field>
      {task.after && task.after.length > 0 && (
        <Field label="After" changed={task.changed?.includes('after')}>
          {task.after.map((n) => `task ${n}`).join(', ')}
        </Field>
      )}
      <Field label="Goal" changed={task.changed?.includes('goal')}>
        {task.goal}
      </Field>
      {task.reuse.length > 0 && (
        <Field label="Reuse" changed={task.changed?.includes('reuse')}>
          <ul className="flex flex-col gap-1">
            {task.reuse.map((entry) => (
              <li key={entry.path}>
                <code className="font-mono text-xs">{entry.path}</code>: {entry.use}
              </li>
            ))}
          </ul>
        </Field>
      )}
      <Field label="Done" changed={task.changed?.includes('done')}>
        {task.done}
      </Field>
      <Field label="Other tasks build">
        <span className="text-text-muted">{others.map((other) => `${other.builds.map((node) => node.title).join(', ')} (task ${other.n})`).join('; ') || 'nothing'}</span>
      </Field>
    </>
  )
}

/** A task's run, above its fields: its checks while they run, why it failed, or its escalation. */
function RunPart({ task, onTask }: { task: PlanTask; onTask: (action: TaskAction) => void }) {
  const run = task.run!
  const act = (label: string, action: TaskAction, color?: string): ActionItem => ({ label, color, onClick: () => onTask(action) })
  const muted = 'var(--color-text-muted)'

  switch (run.status) {
    case 'building':
      return (
        <div className="flex flex-col gap-1.5">
          {run.stats && (
            <p className="text-xs text-text-muted">
              {run.stats.turns}/{run.stats.maxTurns} turns · ${run.stats.costUsd.toFixed(2)} · {Math.round(run.stats.contextTokens / 1000)}K context
            </p>
          )}
          <Actions actions={[act('Stop', { kind: 'stop' }, muted)]} />
        </div>
      )
    case 'checking':
      return run.checks ? <CheckRunsView heading={`Checking task ${task.n} at submit`} checks={run.checks} onStop={(rule) => onTask({ kind: 'stop-check', rule })} /> : null
    case 'failed':
      return (
        <div className="flex flex-col gap-2">
          {run.failure && <RunFailureView agent={`Task ${task.n}`} failure={run.failure} />}
          <Actions actions={[act('Retry', { kind: 'retry' }, 'var(--color-primary)')]} />
        </div>
      )
    case 'stopped':
      return (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-text-muted">Stopped by you. Its work so far is kept; Retry brings it back to carry on.</p>
          <Actions actions={[act('Retry', { kind: 'retry' }, 'var(--color-primary)')]} />
        </div>
      )
    case 'escalated':
      return (
        <div className="flex flex-col gap-2">
          <p className="w-fit rounded-md border border-warning/50 bg-warning/10 px-3 py-1.5 text-xs">{run.escalation}</p>
          <Actions actions={[act('Override', { kind: 'override' }, 'var(--color-warning)'), act('Change rule', { kind: 'change-rule' })]} />
        </div>
      )
    default:
      return null
  }
}

/** A labelled field of a task, with a bar beside it when the latest round changed it. */
function Field({ label, changed, children }: { label: string; changed?: boolean; children: ReactNode }) {
  return (
    <div className={`grid grid-cols-[7rem_1fr] gap-2 ${changed ? '-ml-2 border-l-2 border-primary pl-1.5' : ''}`}>
      <span className="text-text-muted">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}
