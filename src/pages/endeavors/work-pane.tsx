import { useCallback, useEffect, useState } from 'react'
import type { DialogueTurn, EndeavorView, PipeStart, ProjectRef } from '../../../shared/api-types'
import { BuildPlanBody } from '../../components/endeavor/build-plan'
import { Endeavor } from '../../components/endeavor/endeavor'
import { EndeavorMapHeader } from '../../components/endeavor/endeavor-map-header'
import { RunFailureView } from '../../components/endeavor/run-states'
import { Markdown } from '../../components/markdown'
import { ExplorerNav } from '../../components/nav/explorer-nav'
import { PaneLayout } from '../../components/pane-layout/pane-layout'
import { ENDEAVOR_COLORS } from '../../components/status-pill'
import { rollUpStrips } from '../../components/endeavor/pipeline-strip'
import type { TreeMapNode } from '../../components/tree-map/tree-map'
import type { ActionItem } from '../../components/actions'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'
import { endeavorPath } from '../../lib/endeavor-path'
import { projectPath } from '../../lib/projects'

/** One endeavor's view, refetched whenever the API says its root changed. */
export function useEndeavor(project: ProjectRef, id: string) {
  const [view, setView] = useState<EndeavorView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const root = id.split('.')[0]!
  const load = useCallback(() => {
    api
      .endeavor(project.dir, id)
      .then((next) => {
        setView(next)
        setError(null)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [project.dir, id])
  useEffect(() => {
    setView(null)
    load()
  }, [load])
  useAppEvents((event) => {
    if (event.type === 'endeavor' && event.project === project.dir && event.root === root) load()
  })
  return { view, error, reload: load }
}

function Turn({ turn }: { turn: DialogueTurn }) {
  return (
    <div className="flex flex-col gap-1 pb-3">
      <div className={`text-sm font-semibold ${turn.who === 'code' ? 'text-text-muted' : ''}`}>{turn.name}</div>
      <Markdown text={turn.text} className={turn.who === 'code' ? 'text-text-muted' : ''} />
      {turn.findings && (
        <details className="mt-1 rounded-md border border-trim px-2 py-1 text-sm">
          <summary className="cursor-pointer text-text-muted">Findings</summary>
          <Markdown text={turn.findings} className="pt-1" />
        </details>
      )}
    </div>
  )
}

/**
 * The card's body: what the node is, its Answer (or its build plan, once it has one), what a run
 * offers for your Accept, then the conversations of its runs (labelled by pipe when there are several).
 */
function Body({ view, nodeLink }: { view: EndeavorView; nodeLink: (id: string) => string }) {
  const name = (pipe: string) => view.pipeline?.pipes.find((p) => p.id === pipe)?.name ?? pipe
  const opening = view.conversations[0]?.turns[0]
  // A new root's explanation is its first message, which is also its first conversation's opening turn: show it once
  const explanationIsOpening = Boolean(opening && opening.who === 'you' && opening.text.trim() === view.explanation.trim())
  return (
    <div className="flex flex-col gap-3">
      {view.explanation && !explanationIsOpening && <Markdown text={view.explanation} />}
      {view.dependsOn.length > 0 && <p className="text-sm text-text-muted">Depends on: {view.dependsOn.map((d) => d.title).join(', ')}</p>}
      {view.plan && <BuildPlanBody plan={view.plan} nodeLink={nodeLink} />}
      {view.answer !== null && !view.plan && (
        <div className="flex flex-col gap-1 rounded-lg border border-trim p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">Answer</div>
          <Markdown text={view.answer || '(empty)'} />
        </div>
      )}
      {view.pipeRun?.offer && (
        <div className="flex flex-col gap-1 rounded-lg border border-trim p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">{name(view.pipeRun.pipe)} offers its approval</div>
          <Markdown text={view.pipeRun.offer.summary} />
        </div>
      )}
      {view.conversations
        .filter((c) => c.turns.length > 0)
        .map((c) => (
          <div key={`${c.pipe} ${c.unit}`} className="flex flex-col pt-1">
            {view.conversations.length > 1 && <div className="pb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{name(c.pipe)}</div>}
            {c.turns.map((turn, i) => (
              <Turn key={i} turn={turn} />
            ))}
          </div>
        ))}
      {view.run?.halt === 'failed' && view.run.failure && <RunFailureView agent={view.run.agent[0]!.toUpperCase() + view.run.agent.slice(1)} failure={view.run.failure} />}
      {view.planAction?.kind === 'blocked' && <p className="text-sm text-text-muted">Plan build isn’t available. {view.planAction.reason}</p>}
      <PipelineDetails view={view} />
    </div>
  )
}

const startWords = (start: PipeStart, title: (id: string) => string) => {
  const list = (ids: string[]) => (ids.length ? ids.map(title).join(', ') : 'none')
  if (start.startable) return `${start.waitsOnYou ? 'Waiting on your Start' : 'Can start'}. Batch: ${list(start.batch)}. Context: ${list(start.context)}.`
  if (!start.waitMet) return `Waiting on ${list(start.waitingOn)}.`
  if (start.overlap.length) return `Held by a run on ${list(start.overlap)}.`
  return 'Nothing to do: every node is past it.'
}

/**
 * Where this node is in its root's pipeline, shown plainly until chunk 4 designs it: the pill,
 * and each unit a pipe could start on that holds this node, with its wait and batch.
 */
function PipelineDetails({ view }: { view: EndeavorView }) {
  const title = (id: string) => view.nodes.find((n) => n.id === id)?.title ?? id
  const name = (pipe: string) => view.pipeline?.pipes.find((p) => p.id === pipe)?.name ?? pipe
  if (!view.pipeline) return <p className="text-sm text-text-muted">No pipeline. {view.pipelineProblem}</p>
  return (
    <details className="rounded-md border border-trim px-2 py-1 text-sm">
      <summary className="cursor-pointer text-text-muted">
        Pipeline: {view.pipeline.name}
        {view.pill && ` · ${view.pill.label}`}
      </summary>
      <ul className="flex flex-col gap-1 py-1">
        {view.starts.map((start) => (
          <li key={`${start.pipe} ${start.unit}`}>
            <span className="font-medium">
              {name(start.pipe)} at {title(start.at)}
            </span>{' '}
            <span className="text-text-muted">{startWords(start, title)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * The work pane for one endeavor, read from the project: the full card (its Dialogue while it
 * has one, its Answer once solved) with the stage's actions and the message box, its children as
 * cards, and the tree map of its root.
 */
export function WorkPane({ project, id }: { project: ProjectRef; id: string }) {
  const { view, error } = useEndeavor(project, id)
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  if (error && !view) return <div className="p-4 text-text-muted">{error}</div>
  if (!view) return null

  const link = (target: string) => endeavorPath(project, target)
  const progress = rollUpStrips(view.nodes)
  const pipeNames = Object.fromEntries((view.pipeline?.pipes ?? []).map((p) => [p.id, p.name]))
  const children = view.nodes.filter((n) => n.parentId === id)
  const childCount = (nodeId: string) => {
    const kids = view.nodes.filter((n) => n.parentId === nodeId)
    return { complete: kids.filter((k) => progress.get(k.id) === 'complete').length, total: kids.length }
  }
  const act = (label: string, run: () => Promise<unknown>) => async () => {
    setBusy(label)
    setActionError(null)
    try {
      await run()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const acting = Boolean(view.run && !view.run.halt)
  const color = ENDEAVOR_COLORS.idle
  const muted = 'var(--color-text-muted)'
  const pipeName = (pipe: string) => pipeNames[pipe] ?? pipe
  const pipeRun = view.pipeRun
  // Manual pipes your press would start here, the one asked for first (chunk 4 designs these controls)
  const starts = view.starts.filter((s) => s.at === id && s.pressable).sort((a, b) => Number(b.waitsOnYou) - Number(a.waitsOnYou))
  const actions: ActionItem[] = acting
    ? [{ label: 'Stop', color: muted, onClick: act('Stop', () => api.stop(project.dir, id)) }]
    : view.run?.halt === 'failed' || pipeRun?.status === 'failed'
      ? [{ label: 'Retry', color, onClick: act('Retry', () => api.retry(project.dir, id)) }]
      : pipeRun?.waitingFor === 'accept'
        ? [{ label: `Accept ${pipeName(pipeRun.pipe)}`, color, onClick: act(`Accept ${pipeName(pipeRun.pipe)}`, () => api.accept(project.dir, id)) }]
        : view.planAction?.kind === 'build-plan'
          ? [{ label: 'Build plan', color, onClick: act('Build plan', () => api.buildPlan(project.dir, id)) }]
          : view.planAction?.kind === 'plan-build'
            ? [{ label: 'Plan build', color, onClick: act('Plan build', () => api.planBuild(project.dir, id)) }]
            : pipeRun
              ? []
              : starts.map((s) => ({ label: `Start ${pipeName(s.pipe)}`, color: s.waitsOnYou ? color : muted, onClick: act(`Start ${pipeName(s.pipe)}`, () => api.startPipe(project.dir, id, s.pipe)) }))

  // While its plan is scoped or waits for Build plan, the message box takes feedback on the plan
  const planFeedback = view.run?.agent === 'scoping' || Boolean(view.plan && !view.plan.tasks.some((t) => t.run))
  const placeholder = planFeedback
    ? 'Feedback on the plan'
    : pipeRun?.waitingFor === 'accept'
      ? `Decline ${pipeName(pipeRun.pipe)}: say what to change`
      : pipeRun
        ? 'Reply'
        : starts[0]
          ? `Write to start ${pipeName(starts[0].pipe)}`
          : 'Nothing here takes a message now'

  const mapNodes: TreeMapNode[] = view.nodes.map((node) => ({
    id: node.id,
    parentId: node.parentId,
    title: node.title,
    link: link(node.id),
    lineColor: progress.get(node.id) === 'complete' ? ENDEAVOR_COLORS.complete : undefined,
    content: <Endeavor mode="chip" title={node.title} strip={node.strip} progress={progress.get(node.id)} childCount={childCount(node.id)} />,
  }))

  const parent = view.ancestors[view.ancestors.length - 1]
  return (
    <>
      <ExplorerNav
        levels={[{ name: project.name, link: projectPath(project) }, ...view.ancestors.map((a) => ({ name: a.title, link: link(a.id) })), { name: view.title, link: link(id) }]}
        map={{
          nodes: mapNodes,
          currentId: id,
          header: (
            <EndeavorMapHeader
              title={view.nodes.find((n) => n.id === view.root)?.title ?? view.root}
              progress={[...progress.values()]}
              usageLimit={view.run?.halt === 'paused' && view.run.stats.resumesAt ? { resumesAt: view.run.stats.resumesAt, paused: 1 } : undefined}
            />
          ),
        }}
      />
      <PaneLayout
        mode="main-side"
        left={
          <Endeavor
            mode="full"
            heroId={id}
            title={view.title}
            childCount={childCount(id)}
            parent={parent ? { title: parent.title, link: link(parent.id) } : undefined}
            strip={view.strip}
            pipeNames={pipeNames}
            progress={progress.get(id)}
            actions={actions.map((a) => ({ ...a, label: busy === a.label ? `${a.label}…` : a.label }))}
            queued={view.queued}
            onSend={(text) => void act('send', () => api.sendMessage(project.dir, id, text))()}
            placeholder={placeholder}
            run={acting || view.run?.halt === 'paused' ? view.run?.stats : undefined}
          >
            <Body view={view} nodeLink={link} />
            {actionError && <p className="text-sm text-error">{actionError}</p>}
          </Endeavor>
        }
        right={children.map((child) => (
          <Endeavor
            key={child.id}
            mode="card"
            heroId={child.id}
            title={child.title}
            summary={child.summary}
            strip={child.strip}
            pipeNames={pipeNames}
            progress={progress.get(child.id)}
            childCount={childCount(child.id)}
            link={link(child.id)}
          />
        ))}
      />
    </>
  )
}
