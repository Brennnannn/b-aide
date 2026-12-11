import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { DialogueTurn, EndeavorView, ProjectRef, RuleSuggestion } from '../../../shared/api-types'
import { unitTop } from '../../../shared/node-state'
import { ApprovalView } from '../../components/endeavor/approval-view'
import { Endeavor } from '../../components/endeavor/endeavor'
import { EndeavorMapHeader } from '../../components/endeavor/endeavor-map-header'
import { OverrideDialog } from '../../components/endeavor/override-dialog'
import { SendBackDialog } from '../../components/endeavor/send-back-dialog'
import { RuleSteps } from '../../components/endeavor/procedure'
import { SignOffReportView } from '../../components/endeavor/sign-off'
import { RunFailureView } from '../../components/endeavor/run-states'
import { Markdown } from '../../components/markdown'
import { ExplorerNav } from '../../components/nav/explorer-nav'
import { PaneLayout } from '../../components/pane-layout/pane-layout'
import { ENDEAVOR_COLORS, PROGRESS_COLORS } from '../../components/status-pill'
import { rollUpStrips } from '../../components/endeavor/pipeline-strip'
import type { TreeMapNode } from '../../components/tree-map/tree-map'
import type { ActionItem } from '../../components/actions'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'
import { endeavorPath } from '../../lib/endeavor-path'
import { projectPath } from '../../lib/projects'

/**
 * One endeavor's view, refetched whenever the API says its root changed. Moving to another node
 * keeps the last view until the new one arrives (the work pane draws the new node's card from it
 * meanwhile, so the hero animation has a card to morph into); a reply for a node you've left is
 * dropped.
 */
export function useEndeavor(project: ProjectRef, id: string) {
  const [view, setView] = useState<EndeavorView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const root = id.split('.')[0]!
  const current = useRef(id)
  current.current = id
  const load = useCallback(() => {
    api
      .endeavor(project.dir, id)
      .then((next) => {
        if (current.current !== id) return
        setView(next)
        setError(null)
      })
      .catch((err: unknown) => current.current === id && setError(err instanceof Error ? err.message : String(err)))
  }, [project.dir, id])
  useEffect(() => {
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
 * The card's body: what the node is, its Answer, the artifacts of consolidated units started on it
 * (Scope's plan), a link to the card holding a run on it that was started higher up, the approval
 * view while a run waits for your Accept, then the conversations of its runs (labelled by pipe
 * when there are several).
 */
function Body({ view, nodeLink, approval, onStop }: { view: EndeavorView; nodeLink: (id: string) => string; approval: ReactNode; onStop: () => void }) {
  const name = (pipe: string) => view.pipeline?.pipes.find((p) => p.id === pipe)?.name ?? pipe
  const title = (node: string) => view.nodes.find((n) => n.id === node)?.title ?? node
  // A thrower paused on its concern, on each node it covers (decided 2026-12-10: a line in the body)
  const paused = (view.strip?.segments ?? []).filter((s) => s.state === 'paused' && s.pausedOn)
  const opening = view.conversations[0]?.turns[0]
  // A new root's explanation is its first message, which is also its first conversation's opening turn: show it once
  const explanationIsOpening = Boolean(opening && opening.who === 'you' && opening.text.trim() === view.explanation.trim())
  return (
    <div className="flex flex-col gap-3">
      {view.explanation && !explanationIsOpening && <Markdown text={view.explanation} />}
      {view.dependsOn.length > 0 && <p className="text-sm text-text-muted">Depends on: {view.dependsOn.map((d) => d.title).join(', ')}</p>}
      {view.answer !== null && (
        <div className="flex flex-col gap-1 rounded-lg border border-trim p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">Answer</div>
          <Markdown text={view.answer || '(empty)'} />
        </div>
      )}
      {view.artifacts.map((a) => (
        <div key={a.unit} className="flex flex-col gap-1 rounded-lg border border-trim p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            {a.pipeName}
            {a.pending && <span className="normal-case tracking-normal font-normal"> · not landed yet</span>}
          </div>
          <Markdown text={a.text || '(empty)'} />
        </div>
      ))}
      {paused.map((s) => (
        <p key={`paused ${s.pipe}`} className="text-sm text-text-muted">
          {name(s.pipe)} paused on{' '}
          <Link to={nodeLink(s.pausedOn!)} viewTransition className="underline hover:text-text">
            {title(s.pausedOn!)}
          </Link>
          {s.unit && unitTop(s.unit) !== view.id && (
            <>
              ; the run is on{' '}
              <Link to={nodeLink(unitTop(s.unit))} viewTransition className="underline hover:text-text">
                {title(unitTop(s.unit))}
              </Link>
              ’s card
            </>
          )}
          .
        </p>
      ))}
      {(view.strip?.holding ?? []).map((h) => (
        <p key={`holding ${h.pipe} ${h.unit}`} className="text-sm text-text-muted">
          Holding up {name(h.pipe)}:{' '}
          <Link to={nodeLink(unitTop(h.unit))} viewTransition className="underline hover:text-text">
            {title(unitTop(h.unit))}
          </Link>
        </p>
      ))}
      {view.elsewhere && view.elsewhere.label && !paused.some((s) => s.pipe === view.elsewhere!.pipe) && (
        <p className="text-sm text-text-muted">
          {view.elsewhere.label}: the run is on{' '}
          <Link to={nodeLink(view.elsewhere.top)} viewTransition className="underline hover:text-text">
            {view.elsewhere.topTitle}
          </Link>
          ’s card.
        </p>
      )}
      {approval}
      {view.signOff && (
        <SignOffReportView
          report={view.signOff}
          checks={view.pipeRun?.kind === 'sign-off' ? view.pipeRun.procedure : undefined}
          nodeLink={nodeLink}
          onStopCheck={onStop}
        />
      )}
      {view.pipeRun?.problem && (
        <p className="text-sm text-error">
          {name(view.pipeRun.pipe)} couldn’t start: {view.pipeRun.problem}
        </p>
      )}
      {view.pipeRun?.procedure && view.pipeRun.kind !== 'sign-off' && (view.pipeRun.kind === 'mechanical' || view.pipeRun.waitingFor === 'continue') && (
        <RuleSteps rules={view.pipeRun.procedure.rules} notMatched={view.pipeRun.procedure.notMatched} at={view.pipeRun.procedure.at} pipeName={name(view.pipeRun.pipe)} onStop={onStop} />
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
    </div>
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
  const [overriding, setOverriding] = useState<string | null>(null)
  const navigate = useNavigate()
  const [sendingBack, setSendingBack] = useState(false)
  // The pane stays mounted across a tree's nodes: a press's state belongs to the node it was on
  useEffect(() => {
    setBusy(null)
    setActionError(null)
  }, [id])

  if (error && !view) return <div className="p-4 text-text-muted">{error}</div>
  if (!view) return null
  if (view.id !== id) return <Loading project={project} view={view} id={id} />

  const link = (target: string) => endeavorPath(project, target)
  const { progress, done } = rollUpStrips(view.nodes)
  const pipeNames = Object.fromEntries((view.pipeline?.pipes ?? []).map((p) => [p.id, p.name]))
  const children = view.nodes.filter((n) => n.parentId === id)
  const childCount = (nodeId: string) => {
    const kids = view.nodes.filter((n) => n.parentId === nodeId)
    return { complete: kids.filter((k) => done.get(k.id)).length, total: kids.length }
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
  /** A rule's page in the Rules tab: the project's, or yours. */
  const rulePath = (scope: string, rule: string) => (scope === 'user' ? `/rules/user/${encodeURIComponent(rule)}` : `/rules/project/${encodeURIComponent(project.name)}/${encodeURIComponent(rule)}`)
  // An escalated rule: Override it here, or Change it with the legislator (chunk 9), which opens its page with the case
  const escalationActions = (rule: string): ActionItem[] => [
    { label: view.ruleChanges[rule] ? `Changing ${rule}` : `Change ${rule}`, color: muted, onClick: act(`Change ${rule}`, async () => {
      const opened = await api.changeRule(project.dir, id, rule)
      navigate(rulePath(opened.scope, opened.rule))
    }) },
    { label: `Override ${rule}`, color: muted, onClick: () => setOverriding(rule) },
  ]
  // Pipe wrong (chunk 11): the plumber on the escalated run's pipe, with the case; its Save restarts the run fresh. Not Sign-off: it has no plumber
  const pipeWrongActions = (pipe: string): ActionItem[] =>
    pipe === 'sign-off'
      ? []
      : [{ label: view.pipeChange ? `Changing ${pipeNames[pipe] ?? pipe} pipe` : `Change ${pipeNames[pipe] ?? pipe} pipe`, color: muted, onClick: act('Change pipe', async () => {
          const opened = await api.changePipe(project.dir, id)
          navigate(`/pipes/project/${encodeURIComponent(project.name)}/${encodeURIComponent(opened.pipe)}`)
        }) }]
  const onSuggestion = (suggestion: RuleSuggestion, action: 'accept' | 'dismiss') =>
    act(`${action} ${suggestion.id}`, async () => {
      if (action === 'accept' && suggestion.kind === 'pipe') {
        const opened = await api.acceptPipeSuggestion(project.dir, id, suggestion.id)
        navigate(`/pipes/project/${encodeURIComponent(project.name)}/${encodeURIComponent(opened.pipe)}`)
        return
      }
      const opened = await api.suggestion(project.dir, id, suggestion.id, action)
      if (action === 'accept' && 'scope' in opened) {
        const base = opened.scope === 'user' ? '/rules/user' : `/rules/project/${encodeURIComponent(project.name)}`
        navigate(opened.rule ? `${base}/${encodeURIComponent(opened.rule)}` : `${base}/new?change=${opened.id}`)
      }
    })
  const color = ENDEAVOR_COLORS.idle
  const muted = 'var(--color-text-muted)'
  const pipeName = (pipe: string) => pipeNames[pipe] ?? pipe
  const pipeRun = view.pipeRun
  // Manual pipes your press would start here, the one asked for first; a reopen of an approved unit is muted
  const starts = view.starts.filter((s) => s.at === id && s.pressable).sort((a, b) => Number(b.waitsOnYou) - Number(a.waitsOnYou))
  const ringed = PROGRESS_COLORS['needs-work']
  // Your words start the earliest agent pipe your press works for, as the server picks it; a mechanical pipe takes none
  const messageStart = view.starts.find((s) => s.at === id && s.pressable && view.pipeline?.pipes.find((p) => p.id === s.pipe)?.kind !== 'mechanical')
  const step = (answer: 'continue' | 'skip' | 'abort') => act(answer, () => api.answerStep(project.dir, id, answer))
  const pipeLabel = pipeRun ? pipeName(pipeRun.pipe) : ''
  const abortPipe = { label: 'Abort', color: muted, confirm: `Abort ${pipeLabel}? It stops here, and only Start ${pipeLabel} runs it again.`, onClick: step('abort') }
  // A mechanical pipe's steps, an agent pipe's exit at a confirm step, or a rule that escalated (decided 2026-12-09: Continue / Retry on the card)
  const signOff = pipeRun?.kind === 'sign-off'
  const decline = { label: 'Decline', color: muted, onClick: () => setSendingBack(true) }
  const stepActions: ActionItem[] | null = !pipeRun
    ? null
    : signOff && pipeRun.status === 'waiting' && pipeRun.waitingFor === 'accept'
      ? [{ label: 'Sign off', color: ringed, onClick: act('Sign off', () => api.accept(project.dir, id)) }, decline]
      : signOff && pipeRun.status === 'waiting' && pipeRun.waitingFor === 'reply'
        ? [...(pipeRun.escalated ?? []).flatMap((rule) => escalationActions(rule)), ...(pipeRun.escalated?.length ? pipeWrongActions(pipeRun.pipe) : []), { ...decline, color: ringed }]
        : signOff && pipeRun.status === 'running' && pipeRun.waitingFor !== 'continue'
          ? [{ label: 'Stop', color: muted, onClick: act('Stop', () => api.stop(project.dir, id)) }]
    : pipeRun.problem
      ? [{ label: 'Retry', color: ringed, onClick: act('Retry', () => api.retry(project.dir, id)) }]
      : pipeRun.waitingFor === 'continue'
        ? [
            { label: 'Continue', color: ringed, onClick: step('continue') },
            pipeRun.kind === 'mechanical'
              ? abortPipe
              : { ...abortPipe, confirm: signOff ? 'Abort this step? Its rule fails, and a fix goes back.' : `Abort this step? Its rule fails, and the failure goes back to ${pipeLabel}.` },
          ]
        : pipeRun.kind === 'mechanical' && pipeRun.status === 'running'
          ? [{ label: 'Stop', color: muted, onClick: act('Stop', () => api.stop(project.dir, id)) }]
          : pipeRun.kind === 'mechanical' && pipeRun.status === 'failed'
            ? [
                { label: 'Retry step', color: ringed, onClick: act('Retry step', () => api.retry(project.dir, id)) },
                { label: 'Skip step', color: muted, onClick: step('skip') },
                abortPipe,
              ]
            : !acting && pipeRun.status === 'waiting' && pipeRun.waitingFor === 'reply' && pipeRun.escalated?.length
              ? [...pipeRun.escalated.flatMap((rule) => escalationActions(rule)), ...pipeWrongActions(pipeRun.pipe)]
              : null
  const actions: ActionItem[] = stepActions
    ? stepActions
    : acting
    ? [{ label: 'Stop', color: muted, onClick: act('Stop', () => api.stop(project.dir, id)) }]
    : view.run?.halt === 'failed' || pipeRun?.status === 'failed'
      ? [{ label: 'Retry', color: ringed, onClick: act('Retry', () => api.retry(project.dir, id)) }]
      : pipeRun?.waitingFor === 'accept'
        ? [] // Accept and Decline are the approval view's
        : pipeRun
          ? []
          : [
              ...starts.map((s) => ({ label: `Start ${pipeName(s.pipe)}`, color: s.waitsOnYou ? ringed : muted, onClick: act(`Start ${pipeName(s.pipe)}`, () => api.startPipe(project.dir, id, s.pipe)) })),
              // An aborted pipe after the merge: you shipped it by hand (decided 2026-12-10)
              ...(view.markable ?? []).map((m) => ({
                label: `Mark ${m.pipeName} done`,
                color: muted,
                confirm: `Mark ${m.pipeName} done? None of its steps run: B-aide records that you did it by hand, and it can’t be taken back.`,
                onClick: act(`Mark ${m.pipeName} done`, () => api.markDone(project.dir, id, m.pipe)),
              })),
            ]

  const placeholder = signOff && pipeRun?.status !== 'running'
    ? 'Sign-off has no agent to read your words: Sign off, or Decline'
    : pipeRun?.kind === 'mechanical' || pipeRun?.problem
      ? 'A mechanical pipe takes no messages'
      : pipeRun?.waitingFor === 'continue'
        ? 'Continue or Abort the step first'
        : pipeRun?.waitingFor === 'accept'
      ? `Decline ${pipeName(pipeRun.pipe)}: say what to change`
      : pipeRun?.status === 'paused' && pipeRun.pausedOn
        ? `${pipeName(pipeRun.pipe)} is paused: it carries on by itself`
      : pipeRun
        ? 'Reply'
        : messageStart
          ? `Write to start ${pipeName(messageStart.pipe)}`
          : 'Nothing here takes a message now'

  const approval = pipeRun?.waitingFor === 'accept' && pipeRun.offer && unitTop(pipeRun.unit) === id && !signOff ? (
    <ApprovalView
      project={project.dir}
      id={id}
      offer={pipeRun.offer.commit ?? pipeRun.offer.summary}
      busy={busy === 'accept'}
      onAccept={act('accept', () => api.accept(project.dir, id))}
      onDecline={() => (pipeRun.kind === 'agent' ? document.querySelector<HTMLTextAreaElement>('[data-message-input]')?.focus() : setSendingBack(true))}
    />
  ) : null
  const mapNodes: TreeMapNode[] = view.nodes.map((node) => ({
    id: node.id,
    parentId: node.parentId,
    title: node.title,
    link: link(node.id),
    lineColor: done.get(node.id) ? ENDEAVOR_COLORS.complete : undefined,
    content: <Endeavor mode="chip" title={node.title} strip={node.strip} pipeLooks={view.pipeLooks} progress={progress.get(node.id)} childCount={childCount(node.id)} />,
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
            pipeLooks={view.pipeLooks}
            progress={progress.get(id)}
            actions={actions.map((a) => ({ ...a, label: busy === a.label ? `${a.label}…` : a.label }))}
            queued={view.queued}
            onSend={(text) => void act('send', () => api.sendMessage(project.dir, id, text))()}
            placeholder={placeholder}
            run={acting || view.run?.halt === 'paused' ? view.run?.stats : undefined}
          >
            <Body view={view} nodeLink={link} approval={approval} onStop={act('Stop', () => api.stop(project.dir, id))} />
            {view.suggestions.length > 0 && (
              <Suggestions
                suggestions={view.suggestions}
                pipeName={pipeName}
                busy={busy}
                onAct={(suggestion, action) => void onSuggestion(suggestion, action)()}
                openLink={(s) => (!s.change ? null : s.kind === 'pipe' ? `/pipes/project/${encodeURIComponent(project.name)}/${encodeURIComponent(s.name && pipeNames[s.name] ? s.name : s.pipe)}` : s.name ? rulePath(project.dir, s.name) : `/rules/project/${encodeURIComponent(project.name)}/new?change=${s.change}`)}
              />
            )}
            <OverrideDialog
              rule={overriding}
              pipeName={pipeLabel}
              onClose={() => setOverriding(null)}
              onOverride={(reason) => {
                const rule = overriding
                setOverriding(null)
                if (rule) void act(`Override ${rule}`, () => api.override(project.dir, id, rule, reason))()
              }}
            />
            {pipeRun && (
              <SendBackDialog
                open={sendingBack}
                pipeName={pipeLabel}
                pipes={(view.pipeline?.pipes ?? []).slice(0, Math.max(0, (view.pipeline?.pipes ?? []).findIndex((p) => p.id === pipeRun.pipe)))}
                nodes={view.nodes.filter((n) => (pipeRun.unit.includes('@') ? n.id === unitTop(pipeRun.unit) || n.id.startsWith(unitTop(pipeRun.unit) + '.') : n.id === pipeRun.unit)).map((n) => ({ id: n.id, title: n.title }))}
                onClose={() => setSendingBack(false)}
                onSend={(pipe, nodes, text) => {
                  setSendingBack(false)
                  void act('Send back', () => api.sendBack(project.dir, id, pipe, nodes, text))()
                }}
              />
            )}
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
            pipeLooks={view.pipeLooks}
            progress={progress.get(child.id)}
            childCount={childCount(child.id)}
            link={link(child.id)}
          />
        ))}
      />
    </>
  )
}

/**
 * While a node you moved to loads: its card and its children's cards drawn from the view you
 * came from (same root), so the hero animation morphs the card you pressed into this one. Nothing
 * for a node of another root.
 */
function Loading({ project, view, id }: { project: ProjectRef; view: EndeavorView; id: string }) {
  const node = view.nodes.find((n) => n.id === id)
  if (!node) return null
  const pipeNames = Object.fromEntries((view.pipeline?.pipes ?? []).map((p) => [p.id, p.name]))
  const link = (target: string) => endeavorPath(project, target)
  const parent = node.parentId ? view.nodes.find((n) => n.id === node.parentId) : undefined
  return (
    <PaneLayout
      mode="main-side"
      left={<Endeavor mode="full" heroId={id} title={node.title} parent={parent ? { title: parent.title, link: link(parent.id) } : undefined} strip={node.strip} pipeNames={pipeNames} pipeLooks={view.pipeLooks} />}
      right={view.nodes
        .filter((n) => n.parentId === id)
        .map((child) => (
          <Endeavor key={child.id} mode="card" heroId={child.id} title={child.title} summary={child.summary} strip={child.strip} pipeNames={pipeNames} pipeLooks={view.pipeLooks} link={link(child.id)} />
        ))}
    />
  )
}

/**
 * Runs' suggestions on this card (`suggest_change`, chunk 9): each with what it proposes, Accept
 * (which opens the legislator on the rule with the proposal) and Dismiss. One the legislator has
 * links to its page. A pipe suggestion goes to the plumber, which comes with chunk 11.
 */
function Suggestions({
  suggestions,
  pipeName,
  busy,
  onAct,
  openLink,
}: {
  suggestions: RuleSuggestion[]
  pipeName: (pipe: string) => string
  busy: string | null
  onAct: (suggestion: RuleSuggestion, action: 'accept' | 'dismiss') => void
  openLink: (suggestion: RuleSuggestion) => string | null
}) {
  return (
    <div className="flex flex-col gap-2">
      {suggestions.map((s) => {
        const link = openLink(s)
        return (
          <div key={s.id} className="flex flex-col gap-2 rounded-md border border-trim px-3 py-2 text-sm">
            <span className="text-text-muted">
              {pipeName(s.pipe)} suggests {s.kind === 'rule' ? (s.name ? `changing rule ${s.name}` : 'a new rule') : `changing pipe ${s.name ? pipeName(s.name) : pipeName(s.pipe)}`}
            </span>
            <Markdown text={s.proposal} />
            {s.state === 'accepted' ? (
              link && (
                <Link to={link} className="text-primary hover:underline w-fit">
                  {s.kind === 'pipe' ? 'With the plumber' : 'With the legislator'}
                </Link>
              )
            ) : (
              <div className="flex flex-row gap-2">
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  title={s.kind === 'pipe' ? 'Open the plumber on it' : 'Open the legislator on it'}
                  onClick={() => onAct(s, 'accept')}
                  className="rounded-md border border-trim px-2 py-0.5 hover:bg-hover-1 disabled:opacity-50"
                >
                  Accept
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => onAct(s, 'dismiss')} className="rounded-md border border-trim px-2 py-0.5 hover:bg-hover-1 disabled:opacity-50">
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
