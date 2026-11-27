import type { SignOff, SignOffCheck } from '../../components/endeavor/sign-off'

// TEMPORARY: sample sign-off pages for designing it, on the sample tree in sample-endeavor.tsx.
// Delete once sign-off is prepared from the endeavor's branch.

const passed = (rule: string, kind: SignOffCheck['kind'], seconds: number): SignOffCheck => ({ rule, kind, status: 'passed', seconds })

const allPassed: SignOffCheck[] = [
  passed('format', 'edit rule', 2),
  passed('no-direct-db', 'edit rule', 1),
  passed('color-tokens', 'edit rule', 1),
  passed('typecheck', 'review command', 24),
  passed('lint', 'review command', 11),
  passed('unit-tests', 'review command', 48),
  passed('api-contract', 'review command', 9),
]

const refundApiDiff = `@@ -1,6 +1,22 @@
 import Stripe from 'stripe'
+import { requireRole } from '../auth'

 export const stripe = new Stripe(process.env.STRIPE_KEY!)
+
+/** Refunds a charge in full, or in part when amountCents is given. */
+export async function refundCharge(chargeId: string, requestedBy: string, amountCents?: number) {
+  requireRole(requestedBy, 'support')
+  return stripe.refunds.create({
+    charge: chargeId,
+    amount: amountCents,
+    metadata: { requestedBy },
+  })
+}`

const ledgerDiff = `@@ -12,7 +12,15 @@ export async function handleEvent(event: Stripe.Event) {
   switch (event.type) {
     case 'charge.succeeded':
       return ledger.credit(event.data.object)
-    // refunds were written from the API call
+    case 'charge.refunded': {
+      const charge = event.data.object
+      return ledger.debit(charge, {
+        amountCents: charge.amount_refunded,
+        requestedBy: charge.metadata.requestedBy,
+      })
+    }
   }
 }`

const dialogDiff = `@@ -0,0 +1,12 @@
+export function RefundDialog({ charge }: { charge: Charge }) {
+  const [amount, setAmount] = useState(charge.refundableCents)
+  const [reason, setReason] = useState<ReasonCode>('requested_by_customer')
+  return (
+    <Dialog title="Refund">
+      <AmountPicker max={charge.refundableCents} value={amount} onChange={setAmount} />
+      <ReasonCodes value={reason} onChange={setReason} />
+      <Button onClick={() => refund(charge.id, amount, reason)}>Refund</Button>
+    </Dialog>
+  )
+}`

const emailsDiff = `@@ -3,4 +3,9 @@ export const templates = {
   receipt: 'receipt.mjml',
+  refundIssued: 'refund-issued.mjml',
+  refundLanded: 'refund-landed.mjml',
 }
+
+export const sendRefundIssued = (to: string, amountCents: number) => send(to, templates.refundIssued, { amountCents })`

const routerDiff = `@@ -1,9 +1,14 @@
-app.post('/stripe/charge', chargeHandler)
-app.post('/stripe/refund', refundHandler)
+const handlers: Partial<Record<Stripe.Event.Type, Handler>> = {
+  'charge.succeeded': chargeHandler,
+  'charge.refunded': refundHandler,
+}
+
+app.post('/stripe/webhook', verifySignature, (req, res) => {
+  const handler = handlers[req.event.type]
+  return handler ? handler(req.event, res) : res.sendStatus(204)
+})`

const base: SignOff = {
  summary: 'Everything between the cart and the receipt. This round moves payments onto the current Stripe API: one webhook router, and refunds in full or in part from the dashboard.',
  publish: {
    kind: 'Feature',
    description: 'Push to dev, then a pull request into prod',
    steps: [
      { kind: 'run', text: 'git push origin complete:dev' },
      { kind: 'run', text: 'gh pr create --base prod --head dev --fill' },
      { kind: 'confirm', text: 'Approve and merge the pull request on GitHub' },
      { kind: 'run', text: 'git fetch origin prod && git merge --ff-only origin/prod' },
    ],
  },
  alsoShips: [],
  blocked: null,
  checks: allPassed,
  built: [
    { id: 'checkout', title: 'Checkout', summary: 'Everything between the cart and the receipt.', depth: 0 },
    { id: 'checkout.4f1a2', title: 'Stripe backend update', summary: 'Move payments onto the current Stripe API.', depth: 1 },
    { id: 'checkout.4f1a2.0c93e', title: 'Webhook router', summary: 'One endpoint that routes each Stripe event to its handler.', depth: 2 },
    { id: 'checkout.4f1a2.b7d05', title: 'Refunds', summary: 'Refund a charge in full or in part, back to the card it was paid with.', depth: 2 },
    { id: 'checkout.4f1a2.b7d05.3e9a1', title: 'Refund API', summary: 'Call Stripe to refund a charge in full or in part, and record who asked for it.', depth: 3 },
    { id: 'checkout.4f1a2.b7d05.9d4b8', title: 'Ledger entries', summary: 'Write a ledger entry for each refund from the webhook, never from the API call.', depth: 3 },
    { id: 'checkout.4f1a2.b7d05.6c2f0', title: 'Refund dialog', summary: 'The dashboard dialog where support picks an amount and a reason.', depth: 3 },
    { id: 'checkout.4f1a2.b7d05.c1e7a', title: 'Refund emails', summary: 'Tell the customer when a refund is issued and when it lands on their card.', depth: 3 },
  ],
  designFiles: [
    { path: 'b-aide/endeavors/checkout.md', added: 64, removed: 0 },
    { path: 'b-aide/endeavors/checkout.4f1a2.b7d05.build.md', added: 41, removed: 0 },
    { path: 'b-aide/endeavors/checkout.4f1a2.b7d05.build.1.dialogue.md', added: 18, removed: 0 },
  ],
  tasks: [
    {
      id: 'checkout.4f1a2.build.1',
      subject: 'Webhook router',
      files: [{ path: 'server/stripe/webhook.ts', added: 10, removed: 2 }],
      diff: routerDiff,
    },
    {
      id: 'checkout.4f1a2.b7d05.build.1',
      subject: 'Refund API, Ledger entries',
      files: [
        { path: 'server/stripe/refunds.ts', added: 16, removed: 0 },
        { path: 'server/stripe/handlers.ts', added: 7, removed: 1 },
      ],
      diff: `${refundApiDiff}\n${ledgerDiff}`,
      escalation: { outcome: 'override', note: '"no-direct-db" accepted for the ledger write, "the ledger is the one table outside the repository layer"', dialogueLink: '#' },
    },
    {
      id: 'checkout.4f1a2.b7d05.build.2',
      subject: 'Refund emails',
      files: [
        { path: 'server/email/templates.ts', added: 5, removed: 0 },
        { path: 'server/auth.ts', added: 3, removed: 1 },
      ],
      diff: emailsDiff,
      outside: ['server/auth.ts'],
    },
    {
      id: 'checkout.4f1a2.b7d05.build.3',
      subject: 'Refund dialog',
      files: [{ path: 'web/dashboard/refund-dialog.tsx', added: 12, removed: 0 }],
      diff: dialogDiff,
    },
  ],
  wholeChange: [
    { path: 'server/stripe/webhook.ts', added: 10, removed: 2, diff: routerDiff },
    { path: 'server/stripe/refunds.ts', added: 16, removed: 0, diff: refundApiDiff },
    { path: 'server/stripe/handlers.ts', added: 7, removed: 1, diff: ledgerDiff },
    { path: 'server/email/templates.ts', added: 5, removed: 0, diff: emailsDiff },
    { path: 'web/dashboard/refund-dialog.tsx', added: 12, removed: 0, diff: dialogDiff },
  ],
  cameIn: [
    { kind: 'sign-off', title: 'Sign off: Gift cards', commit: '9c41e2a' },
    { kind: 'rule change', title: 'Rule: color-tokens also covers .css files', commit: '3fd07b1' },
  ],
}

/** Ready: every check passed, and a paused feature would ship with it. */
export const signOffReady: SignOff = {
  ...base,
  alsoShips: [{ title: 'Gift cards', note: 'paused at step 3' }],
}

/** Ship later: Sign off only merges; it waits under the project's Publish. */
export const signOffShipLater: SignOff = {
  ...base,
  publish: null,
}

/** Preparing: checks running in the sign-off worktree, so Sign off waits. */
export const signOffPreparing: SignOff = {
  ...base,
  blocked: 'Preparing: running checks (3 of 7)',
  checks: allPassed.map((check, i) =>
    i < 3 ? check : i === 3 ? { ...check, status: 'running', seconds: 14 } : { ...check, status: 'waiting', seconds: undefined },
  ),
}

/** An overridden failure: shown with its output, doesn't block, and offers Fix instead. */
export const signOffOverridden: SignOff = {
  ...base,
  checks: allPassed.map((check) =>
    check.rule === 'unit-tests'
      ? {
          ...check,
          status: 'overridden',
          override: { task: 'task 2 (Refund emails)', reason: 'flaky on Windows' },
          output: `FAIL  server/email/templates.test.ts > sendRefundIssued
  Error: connect ECONNREFUSED 127.0.0.1:1025
    at TCPConnectWrap.afterConnect (node:net:1555:16)

Tests  1 failed | 212 passed (213)`,
        }
      : check,
  ),
}

/** A failure that became a fix task: Sign off waits for it. */
export const signOffFixing: SignOff = {
  ...base,
  blocked: 'Fix task running for typecheck',
  checks: allPassed.map((check) =>
    check.rule === 'typecheck' ? { ...check, status: 'failed', fixTask: { id: 'checkout.fix.1', status: 'running' } } : check,
  ),
  tasks: [
    ...base.tasks,
    {
      id: 'checkout.fix.1',
      subject: 'Fix: typecheck on the merged result',
      files: [{ path: 'server/billing/invoice.ts', added: 1, removed: 1 }],
      diff: `@@ -40,3 +40,3 @@\n-  total += line.amount\n+  total += line.amountCents`,
      fix: true,
    },
  ],
}
