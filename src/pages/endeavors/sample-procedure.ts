import type { Carried, Procedure, ProcedureStep, ShippedOtherwise } from '../../../shared/api-types'

// TEMPORARY: sample publish procedures for designing the root's card after Sign off, one per
// place a procedure can be. Delete once procedures are read from B-aide's state.

const feature = (statuses: Partial<ProcedureStep>[]): ProcedureStep[] =>
  (
    [
      { kind: 'merge', text: 'Merge into complete' },
      { kind: 'run', text: 'git push origin HEAD:dev' },
      { kind: 'run', text: 'gh pr create --base prod --head dev --title "$B_AIDE_TITLE" --body "$B_AIDE_SUMMARY"' },
      { kind: 'confirm', text: 'Get the PR approved and merged.' },
      { kind: 'run', text: 'git fetch origin && git merge --no-ff origin/prod' },
    ] as const
  ).map((step, i) => ({ ...step, status: 'pending', ...statuses[i] }) as ProcedureStep)

const base: Omit<Procedure, 'steps'> = {
  id: 'publish.7',
  kind: 'Feature',
  description: 'A new feature, shipped through dev to prod.',
  startedBy: 'sign-off',
  startCommit: 'e41c9a2',
  ships: [
    { kind: 'endeavor', title: 'Checkout' },
    { kind: 'endeavor', title: 'Gift cards', note: 'paused at step 3' },
  ],
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

/** A `run` step going: step 3 opening the pull request. */
export const procedureRunning = (): Procedure => ({
  ...base,
  steps: feature([{ status: 'done', seconds: 1 }, { status: 'done', seconds: 4 }, { status: 'running', startedAt: Date.now() - 6_000 }]),
})

/** Waiting at the `confirm` step for you to approve and merge the pull request. */
export const procedureConfirm = (): Procedure => ({
  ...base,
  steps: feature([{ status: 'done', seconds: 1 }, { status: 'done', seconds: 4 }, { status: 'done', seconds: 3 }, { status: 'waiting' }]),
})

/** Stopped at a failing step: the push was rejected. */
export const procedureStopped = (): Procedure => ({
  ...base,
  steps: feature([
    { status: 'done', seconds: 1 },
    {
      status: 'failed',
      seconds: 3,
      failure: 'Exited with code 1.',
      outputPath: '~/.b-aide/publish/publish.7/step-2.log',
      output: `To github.com:acme/checkout.git
 ! [rejected]        HEAD -> dev (fetch first)
error: failed to push some refs to 'github.com:acme/checkout.git'
hint: Updates were rejected because the remote contains work that you do not
hint: have locally. This is usually caused by another repository pushing to
hint: the same ref. If you want to integrate the remote changes, use
hint: 'git pull' before pushing again.`,
    },
  ]),
})

/** Aborted after the failing push: signed off, not shipped. */
export const procedureAborted = (): Procedure => ({
  ...procedureStopped(),
  ended: { how: 'aborted', at: hoursAgo(2) },
})

/** Finished: everything ran, and the root has shipped. */
export const procedureShipped = (): Procedure => ({
  ...base,
  steps: feature([
    { status: 'done', seconds: 1 },
    { status: 'done', seconds: 4 },
    { status: 'done', seconds: 3 },
    { status: 'done', seconds: 5_420 },
    { status: 'done', seconds: 2 },
  ]),
  ended: { how: 'finished', at: hoursAgo(26) },
})

/**
 * Publish again on the aborted root: from complete's tip, no merge, and carrying what landed on
 * complete since the abort.
 */
export const procedurePublishAgain = (): Procedure => ({
  ...base,
  id: 'publish.9',
  startedBy: 'publish-again',
  startCommit: 'a07d3e5',
  ships: [{ kind: 'endeavor', title: 'Checkout', note: 'aborted' }, ...againCarries],
  steps: feature([{}, { status: 'done', seconds: 4 }, { status: 'running', startedAt: Date.now() - 3_000 }]).slice(1),
})

/** What Publish again on the aborted root would carry besides it: what's reached complete since. */
export const againCarries: Carried[] = [
  { kind: 'rule change', title: 'color-tokens also covers .css files', commit: '3fd07b1' },
  { kind: 'commit', title: 'Bump vite to 7.2', commit: '71be0c4' },
]

/** The aborted root, since carried by a later root's finished procedure. */
export const shippedCarried: ShippedOtherwise = { how: 'carried', root: 'Gift cards', procedure: 'publish.8', at: hoursAgo(1) }

/** The aborted root, since marked shipped by you. */
export const shippedByHand: ShippedOtherwise = { how: 'by-hand', at: hoursAgo(0.5) }
