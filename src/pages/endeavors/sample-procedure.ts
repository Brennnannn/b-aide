import type { Procedure, ProcedureStep } from '../../../shared/api-types'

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
  ships: ['Checkout', 'Receipt wording (Ship later)'],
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

/** Signed off with Ship later: the merge, and nothing else ran. */
export const procedureShipLater = (): Procedure => ({
  id: 'sign-off.12',
  kind: null,
  description: '',
  startedBy: 'sign-off',
  startCommit: 'e41c9a2',
  ships: [],
  steps: [{ kind: 'merge', text: 'Merge into complete', status: 'done', seconds: 1 }],
})
