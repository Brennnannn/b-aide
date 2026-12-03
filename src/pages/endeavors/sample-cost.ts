import type { EndeavorCost } from '../../../shared/api-types'

// TEMPORARY: sample costs for designing an endeavor's stats. Delete once the API sums the
// per-run lines in `~/.b-aide/usage.jsonl` over a node and everything under it.

const R = 'checkout.4f1a2.b7d05'

/** Refunds' three tasks, as built in the plan samples (sample-plan.ts). */
const REFUND_TASKS: EndeavorCost['byTask'] = [
  { id: `${R}.build.1`, label: 'Task 1 · Refund API, Ledger entries', runs: 6, submits: 4, reviewRounds: 2, escalations: 1, costUsd: 6.84 },
  { id: `${R}.build.2`, label: 'Task 2 · Refund emails', runs: 3, submits: 2, reviewRounds: 2, escalations: 0, costUsd: 2.31 },
  { id: `${R}.build.3`, label: 'Task 3 · Amount picker, Reason codes, Confirmation', runs: 2, submits: 1, reviewRounds: 1, escalations: 0, costUsd: 1.95 },
]

/** A steady pseudo-random number in [0, 1) from a node's ID, so each node keeps its figures. */
function seeded(id: string) {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return (h % 1000) / 1000
}

/**
 * What `id` has cost, with `nodesBelow` nodes under it. Refunds and the nodes above it include
 * Refunds' tasks; elsewhere the figures are made up from the ID and nothing has been built.
 */
export function sampleCost(id: string, nodesBelow: number): EndeavorCost {
  const built = R.startsWith(id)
  const scale = 1 + nodesBelow * 0.8 + seeded(id)
  const byAgent = [
    { agent: 'Dialogue', runs: Math.round(4 * scale), turns: Math.round(18 * scale), costUsd: 0.42 * scale },
    { agent: 'Scoping', runs: Math.round(1 * scale), turns: Math.round(24 * scale), costUsd: 0.71 * scale },
    ...(built
      ? [
          { agent: 'Build', runs: 11, turns: 412, costUsd: 9.12 },
          { agent: 'Review', runs: 5, turns: 96, costUsd: 1.98 },
          { agent: 'Legislator', runs: 1, turns: 14, costUsd: 0.88 },
        ]
      : []),
  ].sort((a, b) => b.costUsd - a.costUsd)
  return {
    totalUsd: byAgent.reduce((sum, row) => sum + row.costUsd, 0),
    runs: byAgent.reduce((sum, row) => sum + row.runs, 0),
    nodesBelow,
    byAgent,
    byTask: built ? REFUND_TASKS : [],
  }
}
