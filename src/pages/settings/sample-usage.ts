import type { AgentUsage } from '../../../shared/api-types'
import type { AgentId } from './settings-model'

// TEMPORARY: sample evidence for designing the Usage view on Settings > Agents. Delete once the
// API works these figures out from `~/.b-aide/usage.jsonl`.

const none = { fresh: 0, warm: 0, warmHits: 0, small: 0, retry: 0 }

export const SAMPLE_USAGE: Record<AgentId, AgentUsage> = {
  // Too few runs to judge
  legislator: {
    agent: 'legislator',
    since: null,
    runs: 3,
    turns: { median: 14, p90: 21, limit: 40, hitLimit: 0 },
    costUsd: { median: 0.88, total: 2.71 },
    startupTokens: 66_000,
    outcomes: { success: 3, turnLimit: 0, crash: 0, contextFull: 0, usageLimit: 0, stopped: 0 },
    comingBack: { ...none, fresh: 1, warm: 2, warmHits: 2 },
    flags: [],
  },
  plumber: {
    agent: 'plumber',
    since: null,
    runs: 0,
    turns: { median: 0, p90: 0, limit: 40, hitLimit: 0 },
    costUsd: { median: 0, total: 0 },
    startupTokens: 0,
    outcomes: { success: 0, turnLimit: 0, crash: 0, contextFull: 0, usageLimit: 0, stopped: 0 },
    comingBack: none,
    flags: [],
  },
}
