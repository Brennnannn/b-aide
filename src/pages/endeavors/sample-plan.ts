import type { BuildPlan, PlanTask, ReviewRound } from '../../../shared/api-types'
import type { TaskDialogueTurn } from '../../components/endeavor/task-dialogue'

// TEMPORARY: sample build plans for designing the plan on the card, on the Refunds node of the
// sample tree in sample-endeavor.tsx. Delete once plans are parsed from `<id>.build.md`.

const R = 'checkout.4f1a2.b7d05'

const task1: PlanTask = {
  id: `${R}.build.1`,
  n: 1,
  builds: [
    { id: `${R}.3e9a1`, title: 'Refund API' },
    { id: `${R}.9d4b8`, title: 'Ledger entries' },
  ],
  files: ['server/refunds/**', 'server/db/migrations/*_refunds.sql', 'server/routes.ts'],
  rules: ['api', 'db'],
  tools: ['postgres'],
  goal: 'Adds createRefund(orderId, amountCents) in server/refunds/create.ts and the route POST /api/orders/:id/refunds. Task 3’s dialog calls that route and shows RefundError.code on failure, so export RefundError from server/refunds/errors.ts. Leave server/payments/capture.ts alone.',
  reuse: [
    { path: 'server/ledger/post.ts', use: 'postEntry(tx, entry) for both ledger lines, inside the refund’s transaction.' },
    { path: 'server/stripe/client.ts', use: 'the configured stripe instance; don’t construct another.' },
  ],
  done: 'A partial refund on a captured test payment returns 201 and writes two ledger lines that sum to zero; refunding more than the remaining amount returns 422 with RefundError.code = "amount_exceeds_captured".',
}

const task2: PlanTask = {
  id: `${R}.build.2`,
  n: 2,
  builds: [{ id: `${R}.c1e7a`, title: 'Refund emails' }],
  files: ['server/emails/refund-issued.tsx', 'server/webhooks/stripe.ts'],
  rules: ['api', 'email', 'stripe-webhooks'],
  tools: [],
  goal: 'Sends the refund-issued email from the charge.refunded webhook, not from the API call, so a refund made in Stripe’s dashboard emails too. Nothing later depends on it.',
  reuse: [{ path: 'server/emails/layout.tsx', use: 'EmailLayout for the header and footer every email shares.' }],
  done: 'Replaying a charge.refunded test event sends one email to the order’s address with the refunded amount; replaying it again sends nothing.',
}

const task3: PlanTask = {
  id: `${R}.build.3`,
  n: 3,
  builds: [
    { id: `${R}.6c2f0.1a2b3`, title: 'Amount picker' },
    { id: `${R}.6c2f0.4d5e6`, title: 'Reason codes' },
    { id: `${R}.6c2f0.7f8a9`, title: 'Confirmation' },
  ],
  files: ['src/components/RefundDialog.tsx', 'src/pages/orders/OrderDetail.tsx', 'src/api/refunds.ts'],
  rules: ['ui'],
  tools: ['playwright'],
  after: [1],
  goal: 'The dashboard dialog that calls task 1’s route. Shows RefundError.code’s message on failure.',
  reuse: [
    { path: 'src/components/Dialog.tsx', use: 'the app’s dialog shell, with its footer buttons.' },
    { path: 'src/lib/money.ts', use: 'formatCents and parseCents for the amount field.' },
  ],
  done: 'From an order’s page, refunding part of a captured payment shows the confirmation with the amount; an amount over what’s left shows the error inline and sends nothing.',
}

/** Version 1, waiting for Build plan. */
export const planSubmitted: BuildPlan = {
  id: `${R}.build`,
  title: 'Refunds',
  goal: 'Refund a charge in full or in part, back to the card it was paid with.',
  approach:
    'The API and its ledger entries share one database transaction, so they’re one task. Emails are sent from the existing Stripe webhook rather than the API, so they build alongside it; the dialog waits for the endpoint.',
  order: ['Tasks 1 and 2 start at once: no dependencies between them and no shared files.', 'Task 3 waits for task 1: Refund dialog depends on Refund API.'],
  tasks: [task1, task2, task3],
  versions: [],
}

/** Version 2, after your feedback: the migration moved into task 1, emails kept apart. */
export const planRevised: BuildPlan = {
  ...planSubmitted,
  tasks: [
    { ...task1, changed: ['files', 'done'] },
    { ...task2, changed: ['files', 'rules'] },
    task3,
  ],
  versions: [
    {
      from: 1,
      to: 2,
      feedback: 'Put emails in the API task, and the migration should be with the API.',
      response:
        'Moved the migration into task 1. Kept emails separate: they’re sent from the webhook in server/webhooks/stripe.ts, not from the API, and the two tasks share no files, so running them at once can’t conflict.',
      changes: ['task 1 files + server/db/migrations/*_refunds.sql', 'task 2 files − server/db/**', 'task 2 rules − db', 'task 1 done reworded'],
    },
  ],
}

/**
 * Task 2's review log: api-contract failed the first round and passed the second, suggesting a
 * change to a build rule; the first round also suggested a new review command.
 */
export const task2Reviews: ReviewRound[] = [
  {
    commit: '9c41e2a',
    verdicts: [
      {
        rule: 'api-contract',
        pass: false,
        problems: [
          {
            file: 'server/webhooks/stripe.ts',
            line: 48,
            what: 'An event type the handler doesn’t know returns 500, so Stripe retries it for three days.',
            fix: 'Return 200 for unknown event types and log them; only a failed signature returns 400.',
          },
        ],
        suggestion: {
          id: 'sg-replay',
          type: 'review',
          proposal: 'A command that replays each event in server/webhooks/__fixtures__ twice against a test database and fails if the second delivery writes anything or sends an email.',
          state: 'open',
        },
      },
    ],
  },
  {
    commit: 'e07b3f1',
    verdicts: [
      {
        rule: 'api-contract',
        pass: true,
        suggestion: {
          id: 'sg-idempotent',
          type: 'build',
          name: 'stripe-webhooks',
          proposal: 'Say that every handler is idempotent: record event.id in processed_events in the same transaction as its work, and return 200 without acting on an event already recorded. Stripe delivers an event more than once.',
          state: 'open',
        },
      },
    ],
  },
]

/** Building: task 1 running its checks, task 2 merged, task 3 waiting for task 1. */
export const planBuilding = (): BuildPlan => ({
  ...planRevised,
  tasks: [
    {
      ...task1,
      run: {
        status: 'checking',
        checks: [
          { rule: 'format', status: 'passed', seconds: 2 },
          { rule: 'no-direct-db', status: 'passed', seconds: 1 },
          { rule: 'typecheck', status: 'running', startedAt: Date.now() - 12_000 },
          { rule: 'unit-tests', status: 'waiting' },
        ],
      },
    },
    { ...task2, run: { status: 'merged', seconds: 612, reviews: task2Reviews } },
    { ...task3, run: { status: 'waiting', waitingFor: 'task 1' } },
  ],
})

/** Building, with trouble: task 1 escalated, task 2 failed on its turn limit, task 3 waiting. */
export const planTrouble = (): BuildPlan => ({
  ...planRevised,
  tasks: [
    { ...task1, run: { status: 'escalated', escalation: 'The rule "typecheck" failed 3 times on task 1. Override it, or change the rule.' } },
    {
      ...task2,
      run: {
        status: 'failed',
        failure: {
          reason: 'turn-limit',
          detail: 'it reached its 40-turn limit partway through task 2',
          output: 'Edit server/webhooks/stripe.ts\nRan pnpm test webhooks\n  ✗ charge.refunded sends one email (expected 1 call, got 2)\nEdit server/webhooks/stripe.ts',
        },
      },
    },
    { ...task3, run: { status: 'waiting', waitingFor: 'task 1' } },
  ],
})

/** Building, one task going: its session is running. */
export const planRunning = (): BuildPlan => ({
  ...planRevised,
  tasks: [
    { ...task1, run: { status: 'building', startedAt: Date.now() - 95_000, stats: { calls: 18, contextTokens: 52_000, costUsd: 0.64, turns: 18, maxTurns: 60 } } },
    { ...task2, run: { status: 'building', startedAt: Date.now() - 70_000, stats: { calls: 9, contextTokens: 31_000, costUsd: 0.22, turns: 9, maxTurns: 40 } } },
    { ...task3, run: { status: 'waiting', waitingFor: 'task 1' } },
  ],
})

/** Task 1's Dialogue, opened by code's escalation, with the build session's first reply. */
export const task1Dialogue: TaskDialogueTurn[] = [
  { who: 'code', text: 'typecheck failed 3 times on task 1 (Refund API, Ledger entries). Escalated to you.' },
  {
    who: 'claude',
    text: 'The failure is in server/routes.ts: Express’s types give req.params.id as a string, and createRefund takes a number. Parsing it at the route fixes it, but routes.ts is shared with other routes and the parse would change their behaviour too. Two ways on: I add a typed parse just for this route (no rule change), or the typecheck rule skips server/routes.ts until the routes are typed properly.',
  },
]

/** The rules failing on task 1, the escalating one first. */
export const task1Failing = ['typecheck', 'unit-tests']
