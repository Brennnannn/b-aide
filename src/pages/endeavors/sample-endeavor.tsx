import { useState, type ReactNode } from 'react'
import type { EndeavorActivity, ProjectRef, RunStats } from '../../../shared/api-types'
import { ENDEAVOR_COLORS, STAGE_STYLES, activityStyle, progressWithChildren, rollUpProgress } from '../../components/status-pill'
import { Endeavor } from '../../components/endeavor/endeavor'
import { EndeavorMapHeader } from '../../components/endeavor/endeavor-map-header'
import { ExplorerNav } from '../../components/nav/explorer-nav'
import type { TreeMapNode } from '../../components/tree-map/tree-map'
import { ancestry, endeavorPath, parentId } from '../../lib/endeavor-path'
import { projectPath } from '../../lib/projects'
import { PaneLayout, useSidePane } from '../../components/pane-layout/pane-layout'
import { useLocation, useNavigate } from 'react-router-dom'
import { sampleSuggestions, suggestionLink, useSuggestionStates } from '../rules/sample-suggestions'
import { SignOffBody, type SignOff } from '../../components/endeavor/sign-off'
import { CheckRunsView, RunFailureView, formatElapsed } from '../../components/endeavor/run-states'
import { ProcedureBody } from '../../components/endeavor/procedure'
import { BuildPlanBody, type TaskAction } from '../../components/endeavor/build-plan'
import { planBuilding, planRevised, planRunning, planSubmitted, planTrouble, task1Dialogue, task1Failing } from './sample-plan'
import { TaskDialogue } from '../../components/endeavor/task-dialogue'
import { EndeavorStats } from '../../components/endeavor/endeavor-stats'
import { sampleCost } from './sample-cost'
import type { BuildPlan, Carried, Procedure, RuleSuggestion, ShippedOtherwise, TaskRun } from '../../../shared/api-types'
import {
  againCarries,
  procedureAborted,
  procedureConfirm,
  procedurePublishAgain,
  procedureRunning,
  procedureShipped,
  procedureStopped,
  shippedByHand,
  shippedCarried,
} from './sample-procedure'
import { signOffFixing, signOffOverridden, signOffPreparing, signOffReady } from './sample-sign-off'

// TEMPORARY: sample data for designing the endeavor card, one entry per situation it has to
// show. Delete once endeavors are read from the project.

/** The questions the actions that can't be taken back ask first (decided 2026-12-03). */
const CONFIRMS: Record<string, string> = {
  Abort: 'Abort the procedure? It can’t be undone, and what earlier steps did elsewhere stays.',
  'Mark shipped': 'Mark Checkout shipped by hand? It’s recorded as yours, and can’t be undone.',
}

type Sample = {
  label: string
  activity: EndeavorActivity
  /** A function gets the link to a node, for bodies that link into the tree. */
  body: ReactNode | ((link: (id: string) => string) => ReactNode)
  /** A bare label gets the sample colouring below; an object sets its own CSS colour. */
  actions: (string | { label: string; color: string })[]
  placeholder?: string
  run?: RunStats
  /** The account's usage limit is hit, so the map header says when it resets. */
  usageLimit?: boolean
  /** No message box: after Sign off, there's no one to write to. */
  noInput?: boolean
}

const run: RunStats = { calls: 14, contextTokens: 48_200, costUsd: 0.41, turns: 14, maxTurns: 30 }

/** When the sample usage limit resets: the next quarter hour, at least 40 minutes out. */
const resetsAt = new Date(Math.ceil((Date.now() + 40 * 60_000) / 900_000) * 900_000).toISOString()

const buildOutput = `● Edit src/billing/refunds.ts
  ⎿  Updated src/billing/refunds.ts with 14 additions and 3 removals
● Bash(pnpm test billing)
  ⎿  FAIL src/billing/refunds.test.ts
       ✕ partial refund writes one ledger entry (38 ms)
       Expected: 1
       Received: 2
● The webhook and the API call both write the entry. Reading the webhook handler again to
  see which path a partial refund takes.
● Read src/billing/webhooks.ts
  ⎿  Read 212 lines`

/**
 * TEMPORARY: the review commands at a task's submit, ticking. Stop fails the rule with its
 * output so far, as code would.
 */
function SampleChecks() {
  const [started] = useState(() => Date.now())
  const [stopped, setStopped] = useState<number | null>(null)
  const checks = [
    { rule: 'typecheck', status: 'passed' as const, seconds: 14 },
    { rule: 'color-tokens', status: 'passed' as const, seconds: 2 },
    stopped === null
      ? { rule: 'test-suite', status: 'running' as const, startedAt: started - 72_000 }
      : {
          rule: 'test-suite',
          status: 'failed' as const,
          seconds: stopped,
          output: `PASS src/billing/refunds.test.ts
RUNS src/billing/payouts.test.ts

Stopped by you after ${formatElapsed(stopped)}.`,
        },
    { rule: 'api-contract', status: 'waiting' as const },
  ]
  return (
    <CheckRunsView
      heading="Checking task 1 at submit (checkout.4f1a2.build.1)"
      checks={checks}
      onStop={() => setStopped(Math.round((Date.now() - started + 72_000) / 1000))}
    />
  )
}

function Turn({ who, children }: { who: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 pb-3">
      <div className="text-sm font-semibold">{who}</div>
      <div className="text-sm">{children}</div>
    </div>
  )
}

function Line({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <div className={`text-sm py-1 ${muted ? 'text-text-muted' : ''}`}>{children}</div>
}

const dialogue = (
  <>
    <Turn who="Brennan">Refunds should go back to the original card, and partial refunds need to be supported.</Turn>
    <Turn who="Claude">
      Stripe's Refund API handles both. The open question is where the ledger entry is written: in the webhook handler, or
      when we call the API?
    </Turn>
  </>
)

const samples: Sample[] = [
  {
    label: 'Actions demo (3 colours)',
    activity: { stage: 'dialogue', state: 'discussing', acting: false },
    body: dialogue,
    actions: [
      { label: 'Finalize', color: 'mediumseagreen' },
      { label: 'Split into sections', color: 'gold' },
      { label: 'Discard', color: 'tomato' },
    ],
  },
  {
    label: 'Solved, idle',
    activity: { stage: null, state: 'solved', acting: false },
    body: (
      <>
        <Line>Refund a charge in full or in part, back to the card it was paid with.</Line>
        <Line muted>Answer: call Stripe's Refund API from the dashboard; write the ledger entry from the webhook.</Line>
      </>
    ),
    actions: ['Plan build'],
    placeholder: 'Write to reopen the Dialogue',
  },
  {
    label: 'Dialogue, acting',
    activity: { stage: 'dialogue', state: 'discussing', acting: true },
    body: dialogue,
    actions: ['Stop'],
    run,
  },
  {
    label: 'Dialogue, your turn',
    activity: { stage: 'dialogue', state: 'discussing', acting: false },
    body: dialogue,
    actions: ['Finalize'],
  },
  {
    label: 'Scoping, plan submitted',
    activity: { stage: 'scoping', state: 'solved', acting: false },
    body: (link) => <BuildPlanBody plan={planSubmitted} nodeLink={link} />,
    actions: ['Build plan'],
    placeholder: 'Feedback on the plan',
  },
  {
    label: 'Scoping, plan revised',
    activity: { stage: 'scoping', state: 'solved', acting: false },
    body: (link) => <BuildPlanBody plan={planRevised} nodeLink={link} />,
    actions: ['Build plan'],
    placeholder: 'Feedback on the plan',
  },
  {
    label: 'Building, plan (tasks running)',
    activity: { stage: 'building', state: 'solved', acting: true },
    body: (link) => <SamplePlan key="running" make={planRunning} nodeLink={link} />,
    actions: ['Stop'],
  },
  {
    label: 'Building, plan (checks, merged, suggestions)',
    activity: { stage: 'building', state: 'solved', acting: true },
    body: (link) => <SamplePlan key="checks" make={planBuilding} nodeLink={link} />,
    actions: ['Stop'],
  },
  {
    label: 'Building, plan (escalated, failed)',
    activity: { stage: 'building', state: 'solved', acting: false, halt: 'failed' },
    body: (link) => <SamplePlan key="trouble" make={planTrouble} nodeLink={link} />,
    actions: [],
  },
  {
    label: 'Building, acting',
    activity: { stage: 'building', state: 'solved', acting: true },
    body: (
      <>
        <Line muted>Read src/billing/refunds.ts</Line>
        <Line muted>Edit src/billing/refunds.ts</Line>
        <Line muted>Ran pnpm test billing</Line>
      </>
    ),
    actions: ['Stop'],
    run: { ...run, turns: 52, maxTurns: 100, calls: 52, contextTokens: 91_400, costUsd: 1.87 },
  },
  {
    label: 'Building, running checks',
    activity: { stage: 'building', state: 'solved', acting: true },
    body: <SampleChecks />,
    actions: ['Stop'],
    run: { ...run, turns: 61, maxTurns: 100, calls: 61, contextTokens: 98_300, costUsd: 2.04 },
  },
  {
    label: 'Building, paused (usage limit)',
    activity: { stage: 'building', state: 'solved', acting: true, halt: 'paused' },
    body: (
      <>
        <Line muted>Read src/billing/refunds.ts</Line>
        <Line muted>Edit src/billing/refunds.ts</Line>
        <Line muted>Paused on the usage limit. It carries on by itself when the limit resets.</Line>
      </>
    ),
    actions: ['Stop'],
    run: { ...run, turns: 52, maxTurns: 100, calls: 52, contextTokens: 91_400, costUsd: 1.87, resumesAt: resetsAt },
    usageLimit: true,
  },
  {
    label: 'Building, failed (turn limit)',
    activity: { stage: 'building', state: 'solved', acting: false, halt: 'failed' },
    body: <RunFailureView agent="Build" failure={{ reason: 'turn-limit', detail: 'it reached its 100-turn limit partway through task 1', output: buildOutput }} />,
    actions: ['Retry'],
  },
  {
    label: 'Building, escalated',
    activity: { stage: 'building', state: 'solved', acting: false },
    body: <Line>The rule "no-direct-db" failed 3 times on Task 1.</Line>,
    actions: ['Override', 'Change rule'],
  },
  {
    label: 'Reviewing, acting',
    activity: { stage: 'reviewing', state: 'solved', acting: true },
    body: (
      <>
        <Line>✓ typecheck</Line>
        <Line>✓ lint</Line>
        <Line muted>… api-contract</Line>
      </>
    ),
    actions: ['Stop'],
    run: { ...run, turns: 9, maxTurns: 50, calls: 9, contextTokens: 22_000, costUsd: 0.18 },
  },
  procedureSample('Publishing, running step', { stage: 'publishing', state: 'signed-off', acting: true, publish: { at: 'running', step: 3 } }, procedureRunning, []),
  procedureSample('Publishing, confirm step', { stage: 'publishing', state: 'signed-off', acting: false, publish: { at: 'confirm', step: 4 } }, procedureConfirm, ['Continue', 'Abort']),
  procedureSample('Publishing, failed step', { stage: 'publishing', state: 'signed-off', acting: false, halt: 'failed', publish: { at: 'stopped', step: 2 } }, procedureStopped, ['Retry step', 'Skip step', 'Abort']),
  procedureSample('Signed off, aborted', { stage: null, state: 'signed-off', acting: false, publish: { at: 'aborted' } }, procedureAborted, ['Publish again', 'Mark shipped'], {
    againCarries,
  }),
  procedureSample('Publishing again, running step', { stage: 'publishing', state: 'signed-off', acting: true, publish: { at: 'running', step: 2 } }, procedurePublishAgain, []),
  procedureSample('Shipped', { stage: null, state: 'shipped', acting: false }, procedureShipped, []),
  procedureSample('Shipped, carried by a later root', { stage: null, state: 'shipped', acting: false }, procedureAborted, [], { shippedOtherwise: shippedCarried }),
  procedureSample('Shipped, marked by hand', { stage: null, state: 'shipped', acting: false }, procedureAborted, [], { shippedOtherwise: shippedByHand }),
  signOffSample('Sign-off, ready', { stage: 'sign-off', state: 'built', acting: false }, signOffReady, true),
  signOffSample('Sign-off, preparing', { stage: 'sign-off', state: 'built', acting: true }, signOffPreparing, false),
  signOffSample('Sign-off, overridden failure', { stage: 'sign-off', state: 'built', acting: false }, signOffOverridden, true),
  signOffSample('Sign-off, fix task running', { stage: 'building', state: 'built', acting: true }, signOffFixing, false),
]

/**
 * A building plan sample whose task actions do what code would: Stop stops that task, Retry and
 * Override set it building again, Stop on a check sends the failure back to the session. Change
 * rule would open the rule's page (with `?from=` back here); the sample only logs it.
 */
function SamplePlan({ make, nodeLink }: { make: () => BuildPlan; nodeLink: (id: string) => string }) {
  const [plan, setPlan] = useState(make)
  const sidePane = useSidePane()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const suggestionStates = useSuggestionStates()
  const linkFor = (suggestion: RuleSuggestion) => suggestionLink(suggestion, pathname)

  const setRun = (id: string, run: TaskRun) => setPlan((p) => ({ ...p, tasks: p.tasks.map((task) => (task.id === id ? { ...task, run } : task)) }))
  const building = (): TaskRun => ({ status: 'building', startedAt: Date.now(), stats: { calls: 1, contextTokens: 8_000, costUsd: 0.02, turns: 1, maxTurns: 40 } })

  const onTask = (id: string, action: TaskAction) => {
    // Accept starts the legislator with the suggestion and opens the rule's page; Dismiss records it as declined
    if (action.kind === 'suggestion') {
      sampleSuggestions.set(action.suggestion.id, action.answer === 'accept' ? 'accepted' : 'declined')
      if (action.answer === 'accept') navigate(linkFor(action.suggestion))
      return
    }
    // Override and Change rule happen in the task's Dialogue, which takes over the side pane
    if (action.kind === 'override' || action.kind === 'change-rule') {
      const task = plan.tasks.find((t) => t.id === id)!
      sidePane.show({
        id: `task-dialogue:${id}`,
        title: `Task ${task.n}’s Dialogue`,
        content: (
          <SampleTaskDialogue
            key={`${id}:${action.kind}`}
            start={action.kind}
            ruleLink={(rule) => `/rules/project/review/${rule}?from=${encodeURIComponent(pathname)}`}
            onOverride={() => setRun(id, building())}
          />
        ),
      })
      return
    }
    setRun(id, action.kind === 'stop' ? { status: 'stopped' } : building())
  }
  return <BuildPlanBody plan={withSuggestionStates(plan, suggestionStates)} nodeLink={nodeLink} onTask={onTask} suggestionLink={linkFor} />
}

/** The plan with each suggestion's state as code now has it (the sample store outlives the card). */
function withSuggestionStates(plan: BuildPlan, states: Record<string, RuleSuggestion['state']>): BuildPlan {
  const tasks = plan.tasks.map((task) =>
    task.run?.reviews
      ? {
          ...task,
          run: {
            ...task.run,
            reviews: task.run.reviews.map((round) => ({
              ...round,
              verdicts: round.verdicts.map((verdict) =>
                verdict.suggestion && states[verdict.suggestion.id] ? { ...verdict, suggestion: { ...verdict.suggestion, state: states[verdict.suggestion.id]! } } : verdict,
              ),
            })),
          },
        }
      : task,
  )
  return { ...plan, tasks }
}

/**
 * Task 1's Dialogue for the sample: your replies and a granted override land as turns, the way
 * code would write them; granting also sets the task building again.
 */
function SampleTaskDialogue({ start, ruleLink, onOverride }: { start: 'override' | 'change-rule'; ruleLink: (rule: string) => string; onOverride: () => void }) {
  const [turns, setTurns] = useState(task1Dialogue)
  return (
    <TaskDialogue
      turns={turns}
      failing={task1Failing}
      start={start}
      ruleLink={ruleLink}
      onSend={(text) => setTurns((t) => [...t, { who: 'you', text }])}
      onOverride={(rule, reason) => {
        setTurns((t) => [...t, { who: 'code', text: `Override granted: ${rule} (${reason}). Task 1 is building again; review counts ${rule} as passed on its next submit.` }])
        onOverride()
      }}
    />
  )
}

/**
 * A publish procedure sample: its body is the procedure, its actions the step's controls, and
 * there's no message box. Stop on a running step marks it failed, as code would.
 */
function procedureSample(label: string, activity: EndeavorActivity, make: () => Procedure, actions: string[], ending: SampleEnding = {}): Sample {
  return { label, activity, body: <SampleProcedure key={label} make={make} {...ending} />, actions, noInput: true }
}

type SampleEnding = { againCarries?: Carried[]; shippedOtherwise?: ShippedOtherwise }

function SampleProcedure({ make, againCarries, shippedOtherwise }: { make: () => Procedure } & SampleEnding) {
  const [procedure, setProcedure] = useState(make)
  const stop = () =>
    setProcedure((p) => ({
      ...p,
      steps: p.steps.map((s) =>
        s.status === 'running'
          ? {
              ...s,
              status: 'failed',
              seconds: Math.round((Date.now() - (s.startedAt ?? Date.now())) / 1000),
              failure: 'Stopped by you.',
              output: 'Creating pull request for dev into prod in acme/checkout',
              outputPath: '~/.b-aide/publish/publish.7/step-3.log',
            }
          : s,
      ),
    }))
  return (
    <ProcedureBody
      procedure={procedure}
      onStop={stop}
      onOpenOutput={(path) => console.info('Open', path)}
      againCarries={againCarries}
      shippedOtherwise={shippedOtherwise}
    />
  )
}

/**
 * A sign-off page sample: its body is the sign-off view, Sign off is the action when it's
 * available, and the message box is Request fix.
 */
function signOffSample(label: string, activity: EndeavorActivity, signOff: SignOff, canSignOff: boolean): Sample {
  return {
    label,
    activity,
    body: (link) => <SampleSignOff key={label} initial={signOff} nodeLink={link} />,
    actions: canSignOff ? [{ label: 'Sign off', color: 'var(--color-success)' }] : [],
    placeholder: 'Something the checks missed? Describe it to request a fix',
  }
}

/**
 * A sign-off sample whose Stop does what code would: the check fails with its output so far and
 * becomes a fix task, and the next check starts.
 */
function SampleSignOff({ initial, nodeLink }: { initial: SignOff; nodeLink: (id: string) => string }) {
  const [signOff, setSignOff] = useState(initial)
  const onStopCheck = (rule: string) =>
    setSignOff((s) => {
      const at = s.checks.findIndex((check) => check.rule === rule)
      const checks = s.checks.map((check, i) => {
        if (i === at)
          return {
            ...check,
            status: 'failed' as const,
            seconds: check.startedAt ? (Date.now() - check.startedAt) / 1000 : undefined,
            startedAt: undefined,
            output: `Stopped by you after ${Math.round((Date.now() - (check.startedAt ?? Date.now())) / 1000)}s.`,
            fixTask: { id: 'checkout.fix.1', status: 'running' as const },
          }
        if (i === at + 1 && check.status === 'waiting') return { ...check, status: 'running' as const, startedAt: Date.now() }
        return check
      })
      return { ...s, checks }
    })
  return <SignOffBody signOff={signOff} nodeLink={nodeLink} onFixInstead={() => {}} onStopCheck={onStopCheck} />
}

type SampleNode = { title: string; summary: string; activity: EndeavorActivity }

const idle = (state: EndeavorActivity['state']): EndeavorActivity => ({ stage: null, state, acting: false })

/**
 * A small endeavor tree keyed by ID. Parents, children, child counts and the explorer path are
 * all worked out from the IDs, the same way they will be for real endeavors.
 */
const sampleTree: Record<string, SampleNode> = {
  checkout: { title: 'Checkout', summary: 'Everything between the cart and the receipt.', activity: idle('sectioned') },
  'checkout.4f1a2': { title: 'Stripe backend update', summary: 'Move payments onto the current Stripe API.', activity: idle('sectioned') },
  'checkout.4f1a2.0c93e': { title: 'Webhook router', summary: 'One endpoint that routes each Stripe event to its handler.', activity: idle('sectioned') },
  'checkout.4f1a2.b7d05': { title: 'Refunds', summary: 'Refund a charge in full or in part, back to the card it was paid with.', activity: idle('sectioned') },
  'checkout.4f1a2.b7d05.3e9a1': {
    title: 'Refund API',
    summary: 'Call Stripe to refund a charge in full or in part, and record who asked for it.',
    activity: { stage: 'building', state: 'solved', acting: true },
  },
  'checkout.4f1a2.b7d05.6c2f0': {
    title: 'Refund dialog',
    summary: 'The dashboard dialog where support picks an amount and a reason.',
    activity: { stage: 'dialogue', state: 'discussing', acting: false },
  },
  'checkout.4f1a2.b7d05.6c2f0.1a2b3': { title: 'Amount picker', summary: 'Full or partial, capped at what is left to refund.', activity: idle('built') },
  'checkout.4f1a2.b7d05.6c2f0.4d5e6': { title: 'Reason codes', summary: 'The reasons support can pick from.', activity: idle('open') },
  'checkout.4f1a2.b7d05.6c2f0.7f8a9': { title: 'Confirmation', summary: 'What support sees after the refund is sent.', activity: idle('open') },
  'checkout.4f1a2.b7d05.9d4b8': {
    title: 'Ledger entries',
    summary: 'Write a ledger entry for each refund from the webhook, never from the API call.',
    activity: idle('built'),
  },
  'checkout.4f1a2.b7d05.c1e7a': {
    title: 'Refund emails',
    summary: 'Tell the customer when a refund is issued and when it lands on their card.',
    activity: idle('open'),
  },
  'checkout.e81d4': { title: 'Saved cards', summary: 'Let customers keep a card on file.', activity: idle('open') },
  // Other roots, for the sidebar's folders
  'gift-cards': {
    title: 'Gift cards',
    summary: 'Sell and redeem gift cards at checkout.',
    activity: { stage: 'publishing', state: 'signed-off', acting: false, publish: { at: 'confirm', step: 4 } },
  },
  onboarding: { title: 'Onboarding tour', summary: 'A first-run tour of the dashboard.', activity: { stage: 'dialogue', state: 'discussing', acting: true } },
  search: { title: 'Order search', summary: 'Find an order by customer, amount or date.', activity: idle('open') },
  'dark-mode': { title: 'Dark mode', summary: 'A dark theme for the dashboard.', activity: idle('shipped') },
}

/** A root's title and activity, for the sidebar. */
export function sampleRoot(id: string): SampleNode | undefined {
  return sampleTree[id]
}

/**
 * Registers a root made from a draft, so it opens like the rest. Its Dialogue session starts on
 * the first message, so it's in Dialogue with an agent running.
 */
export function addSampleRoot(slug: string, title: string) {
  const node: SampleNode = { title, summary: '', activity: { stage: 'dialogue', state: 'open', acting: true } }
  sampleTree[slug] = node
  allNodes.push({ id: slug, parentId: null, ...node })
  progress.set(slug, 'working')
}

/** The endeavor the sample pane opens on when the URL names none (or an unknown one). */
export const SAMPLE_DEFAULT_ID = 'checkout.4f1a2.b7d05'

export function isSampleId(id: string | undefined): id is string {
  return id !== undefined && id in sampleTree
}

/**
 * TEMPORARY: generated filler endeavors, shown only in the tree map (no links), so the map has
 * a tree big enough to scrub. Seeded, so the same filler appears on every load. Like real
 * endeavors, only leaves can be Built (about half are, so whole subtrees finish and go green);
 * a node that gets children is Split (`sectioned`).
 */
const mapFiller: (SampleNode & { id: string; parentId: string })[] = (() => {
  const words = ['Tax', 'Invoices', 'Coupons', 'Receipts', 'Fraud checks', 'Currency', 'Retries', 'Audit log', 'Payouts',
    'Disputes', 'Wallets', 'Tips', 'Limits', 'Exports', 'Alerts', 'Pricing', 'Bundles', 'Trials', 'Dunning', 'Reports']
  // Sign-off is the root's alone, so no leaf gets it
  const stages = (Object.keys(STAGE_STYLES) as (keyof typeof STAGE_STYLES)[]).filter((stage) => stage !== 'sign-off')
  const waiting: EndeavorActivity['state'][] = ['open', 'discussing', 'solved', 'reopened', 'stale']
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)]!
  // A leaf: half built, the rest waiting, some mid-stage (half of those with an agent running)
  const leaf = (): EndeavorActivity => {
    if (rand() < 0.5) return idle('built')
    const stage = rand() < 0.4 ? pick(stages) : null
    return { stage, state: pick(waiting), acting: stage !== null && rand() < 0.5 }
  }
  const out: (SampleNode & { id: string; parentId: string })[] = []
  const grow = (parent: string, depth: number) => {
    const count = depth === 0 ? 6 : Math.floor(rand() * (depth > 2 ? 3 : 6))
    for (let i = 0; i < count; i++) {
      const id = `${parent}.f${depth}${i}`
      const node = { id, parentId: parent, title: pick(words), summary: '', activity: leaf() }
      out.push(node)
      const before = out.length
      if (depth < 4) grow(id, depth + 1)
      if (out.length > before) node.activity = idle('sectioned')
    }
  }
  grow('checkout.e81d4', 0)
  grow('checkout.4f1a2.0c93e', 1)
  return out
})()

/** Every node, sample and filler, flat; the shape real endeavors will be read into. */
const allNodes = [
  ...Object.entries(sampleTree).map(([id, node]) => ({ id, parentId: parentId(id), ...node })),
  ...mapFiller,
]

/** Each node's progress with its subtree counted, so a parent is complete once all its children are. */
const progress = rollUpProgress(allNodes)

/** The sample endeavors directly under `id`, for its child cards. */
const childIds = (id: string) => Object.keys(sampleTree).filter((other) => parentId(other) === id)

/** Complete children out of all children (filler included). */
function childCount(id: string) {
  const children = allNodes.filter((node) => node.parentId === id)
  return { complete: children.filter((child) => progress.get(child.id) === 'complete').length, total: children.length }
}

/** A root just made: its first message went, and its Dialogue session is reading it. */
const newRootSample: Sample = {
  label: 'New root, Dialogue starting',
  activity: { stage: 'dialogue', state: 'open', acting: true },
  body: null,
  actions: ['Stop'],
  run: { ...run, turns: 1, maxTurns: 40, calls: 1, contextTokens: 6_200, costUsd: 0.02 },
}

type SampleWorkPaneProps = { project: ProjectRef; id: string; firstMessage?: string }

/**
 * TEMPORARY: the work pane for one endeavor of the sample tree. The main card's stage comes
 * from the floating sample picker, so every situation can be tried on any endeavor.
 */
export function SampleWorkPane({ project, id, firstMessage }: SampleWorkPaneProps) {
  const [index, setIndex] = useState(0)
  const [queued, setQueued] = useState<string[]>([])
  const [sent, setSent] = useState<string[]>(firstMessage ? [firstMessage] : [])
  // A root just made from a draft opens on its own situation: your first message, the Dialogue starting
  const list = firstMessage ? [newRootSample, ...samples] : samples
  const sample = list[index] ?? list[0]!
  const node = sampleTree[id]!
  const parent = parentId(id)
  const link = (target: string) => endeavorPath(project, target)
  const sidePane = useSidePane()
  const cost = sampleCost(id, allNodes.filter((other) => other.id !== id && ancestry(other.id).includes(id)).length)

  const pick = (next: number) => {
    setIndex(next)
    setQueued([])
    setSent([])
  }

  const onSend = (text: string) => (sample.activity.acting ? setQueued((q) => [...q, text]) : setSent((s) => [...s, text]))

  const levels = [
    { name: project.name, link: projectPath(project) },
    ...ancestry(id).map((target) => ({ name: sampleTree[target]?.title ?? target, link: link(target) })),
  ]

  const root = ancestry(id)[0]!
  const mapNodes: TreeMapNode[] = allNodes.filter((node) => ancestry(node.id)[0] === root).map((node) => {
    const nodeProgress = progress.get(node.id)!
    return {
      id: node.id,
      parentId: node.parentId,
      title: node.title,
      link: node.id in sampleTree ? link(node.id) : undefined,
      // Green climbs the tree: a line turns green once everything below it is complete
      lineColor: nodeProgress === 'complete' ? ENDEAVOR_COLORS.complete : undefined,
      content: <Endeavor mode="chip" title={node.title} activity={node.activity} progress={nodeProgress} childCount={childCount(node.id)} />,
    }
  })

  return (
    <>
      <ExplorerNav
        levels={levels}
        map={{
          nodes: mapNodes,
          currentId: id,
          header: (
            <EndeavorMapHeader
              title={sampleTree[ancestry(id)[0]!]?.title ?? ''}
              progress={[...progress.values()]}
              usageLimit={sample.usageLimit ? { resumesAt: resetsAt, paused: 3 } : undefined}
            />
          ),
        }}
      />
      <select
        value={index}
        onChange={(e) => pick(Number(e.target.value))}
        className="fixed bottom-4 right-4 z-30 rounded-md border border-trim bg-background px-2 py-1 text-sm shadow"
        title="Sample situation (temporary)"
      >
        {list.map((s, i) => (
          <option key={s.label} value={i}>
            {s.label}
          </option>
        ))}
      </select>
      <PaneLayout
        mode="main-side"
        left={
          <Endeavor
            mode="full"
            heroId={id}
            title={node.title}
            cost={{ usd: cost.totalUsd, onOpen: () => sidePane.show({ id: `cost:${id}`, title: `Cost · ${node.title}`, content: <EndeavorStats cost={cost} /> }) }}
            childCount={childCount(id)}
            parent={parent ? { title: sampleTree[parent]?.title ?? parent, link: link(parent) } : undefined}
            activity={sample.activity}
            progress={progressWithChildren(
              sample.activity,
              allNodes.filter((other) => other.parentId === id).map((child) => progress.get(child.id)!),
            )}
            actions={sample.actions.map((action) =>
              typeof action === 'string'
                ? {
                    label: action,
                    // Sample colouring: stopping actions muted, the rest in the stage's colour
                    color: action === 'Stop' || action === 'Abort' ? 'var(--color-text-muted)' : activityStyle(sample.activity).color,
                    confirm: CONFIRMS[action],
                    onClick: () => console.info(action),
                  }
                : { ...action, onClick: () => {} },
            )}
            queued={queued}
            onSend={sample.noInput ? undefined : onSend}
            placeholder={sample.placeholder}
            run={sample.run}
          >
            {typeof sample.body === 'function' ? sample.body(link) : sample.body}
            {sent.map((text, i) => (
              <Turn key={i} who="Brennan">
                {text}
              </Turn>
            ))}
          </Endeavor>
        }
        right={childIds(id).map((child) => {
          const { title, summary, activity } = sampleTree[child]!
          return (
            <Endeavor
              key={child}
              mode="card"
              heroId={child}
              title={title}
              summary={summary}
              activity={activity}
              progress={progress.get(child)}
              childCount={childCount(child)}
              link={link(child)}
            />
          )
        })}
      />
    </>
  )
}
