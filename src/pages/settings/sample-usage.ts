import type { AgentUsage } from '../../../shared/api-types'
import type { AgentId } from './settings-model'

// TEMPORARY: sample evidence for designing the Usage view on Settings > Agents. Delete once the
// API works these figures out from `~/.b-aide/usage.jsonl`.

const none = { fresh: 0, warm: 0, warmHits: 0, small: 0, retry: 0 }

export const SAMPLE_USAGE: Record<AgentId, AgentUsage> = {
  // Turn limit far above what it uses
  dialogue: {
    agent: 'dialogue',
    since: null,
    runs: 64,
    turns: { median: 4, p90: 8, limit: 30, hitLimit: 0 },
    costUsd: { median: 0.09, total: 7.12 },
    startupTokens: 52_000,
    outcomes: { success: 63, turnLimit: 0, crash: 0, contextFull: 0, usageLimit: 1, stopped: 0 },
    comingBack: { fresh: 9, warm: 31, warmHits: 31, small: 6, retry: 0 },
    flags: [{ setting: 'maxTurns', text: '90% of runs use 8 turns or fewer, under a third of the 30-turn limit. The limit could come down.' }],
  },
  // Fine
  scoping: {
    agent: 'scoping',
    since: null,
    runs: 18,
    turns: { median: 22, p90: 34, limit: 40, hitLimit: 0 },
    costUsd: { median: 0.71, total: 13.4 },
    startupTokens: 61_000,
    outcomes: { success: 18, turnLimit: 0, crash: 0, contextFull: 0, usageLimit: 0, stopped: 0 },
    comingBack: { fresh: 4, warm: 7, warmHits: 7, small: 1, retry: 0 },
    flags: [],
  },
  // Hits its turn limit, and a warm resume missed the cache
  build: {
    agent: 'build',
    since: '2026-11-28T12:00',
    runs: 42,
    turns: { median: 64, p90: 132, limit: 140, hitLimit: 2 },
    costUsd: { median: 1.42, total: 71.9 },
    startupTokens: 58_000,
    outcomes: { success: 39, turnLimit: 2, crash: 0, contextFull: 0, usageLimit: 0, stopped: 1 },
    comingBack: { fresh: 6, warm: 14, warmHits: 12, small: 3, retry: 2 },
    before: { settings: 'Opus · high', runs: 31, costMedianUsd: 2.05, p90Turns: 118, hitLimit: 0 },
    flags: [
      { setting: 'maxTurns', text: '2 of 42 runs hit the turn limit (both building 5 nodes or more). Consider raising the per-node turns or the cap.' },
      { setting: 'comingBack', text: '2 of 14 warm resumes missed the cache, both after 50 minutes or more. Consider lowering Warm minutes.' },
    ],
  },
  // Model changed recently: before and after
  review: {
    agent: 'review',
    since: '2026-12-01T12:00',
    runs: 23,
    turns: { median: 18, p90: 31, limit: 50, hitLimit: 0 },
    costUsd: { median: 0.21, total: 5.3 },
    startupTokens: 44_000,
    outcomes: { success: 23, turnLimit: 0, crash: 0, contextFull: 0, usageLimit: 0, stopped: 0 },
    comingBack: { ...none, fresh: 23 },
    before: { settings: 'Opus · high', runs: 57, costMedianUsd: 0.64, p90Turns: 27, hitLimit: 0 },
    flags: [],
  },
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
}
