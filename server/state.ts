import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { ProcedureStep } from '../shared/api-types'
import { configDir, projectKey, writeJsonAtomic } from './config'

/**
 * B-aide's own state for one project (planning/language.md, Concepts: where that state lives):
 * what the files and git can't show. One `state.json` per project in
 * `~/.b-aide/projects/<project key>/`, written whole and atomically on every change.
 */

/** A worktree B-aide made, and what it needs to reuse it. */
export type WorktreeRecord = {
  path: string
  branch: string | null
  port: number
  /** The setup command's last run there. */
  setup: { status: 'running' | 'done' | 'failed' | 'none'; command: string; output?: string; at: string }
}

/**
 * One agent session (planning/agents.md, Coming back): enough to decide warm, small or fresh,
 * and to resume it with the same system text.
 */
/** Which agent a session is: a pipe's run, or one of the agents not yet ported onto pipes (scoping until chunk 6 of planning/pipeline-build.md). */
export type SessionAgent = 'pipe' | 'scoping' | 'build' | 'review' | 'legislator' | 'plumber'

export type SessionRecord = {
  id: string
  agent: SessionAgent
  /** What it's for: a node, task or fix ID. */
  for: string
  root: string
  runFolder: string
  cwd: string
  model: string
  effort: string
  /** ISO time of its last API call, and its context size then. */
  lastCallAt: string | null
  contextTokens: number
  /** How many runs it has had. */
  runs: number
  /** A pipe's run: how many turns of its conversation it had seen at the end of its last run, and a hash of them, so a hand edit to them forces a fresh session. */
  seenTurns?: number
  seenHash?: string
  /** Set once a session can't be resumed (its context filled, or its earlier turns were edited by hand). */
  noResume?: boolean
}

/** A run going now, for the card: live figures and whether it's halted. */
export type LiveRun = {
  sessionId: string
  agent: SessionRecord['agent']
  for: string
  root: string
  startedAt: string
  calls: number
  turns: number
  maxTurns: number
  contextTokens: number
  costUsd: number
  halt?: 'paused' | 'failed'
  resumesAt?: string
  failure?: { reason: 'turn-limit' | 'crash' | 'context-full'; detail: string; output: string }
  /** Messages you sent while it ran, delivered when it ends its turn. */
  queued: string[]
}

/**
 * A build plan's runtime state, by the target node's ID (planning/agents.md, Scoping session): the
 * plan file says what the plan is; this says where it stands, which the file never does.
 * - `scoping`: a scoping session owns it (running, or failed and waiting for Retry).
 * - `draft`: submitted, on disk uncommitted, waiting for feedback or Build plan.
 * - `cancelled`: a `reopen` cancelled it; the draft on disk, if any, is the earlier plan the next
 *   Plan build revises.
 * - `approved`: Build plan committed it; its tasks are in `tasks`.
 */
export type PlanRecord = {
  status: 'scoping' | 'draft' | 'cancelled' | 'approved'
  /** Your feedback not yet answered by a submitted round, oldest first. */
  feedback?: { name: string; text: string }[]
  /** Code's opener for a revision round with no feedback ("Answers changed: Refund API"). */
  prompt?: string
  /** The endeavor branch's commit when the brief now being worked on was assembled. */
  pendingBase?: string
  /** Approved: the commit of the plan file. */
  commit?: string
}

/**
 * A run of a pipe on a unit, by `runKey(pipe, unit)` (planning/pipeline-build.md, chunk 2): the
 * program state a node's strip adds to its approvals, written by the pipe runner
 * (`server/pipeline/runner.ts`). Its live figures are in `runs` under the same key while a
 * process goes; there a failed run's `halt` wins over `status`. Scoping's runs are still read
 * from `plans` until chunk 6.
 */
export type PipeRunRecord = {
  pipe: string
  unit: string
  root: string
  /** The tree nodes it covers: its batch. */
  nodes: string[]
  status: 'running' | 'waiting' | 'paused' | 'failed' | 'aborted'
  waitingFor?: 'accept' | 'reply' | 'continue'
  /** Paused: the node its concern waits on. */
  pausedOn?: string
  /** The branch's tip when the run began: `B_AIDE_BASE` for its mechanical rules, unless its unit is an artifact. */
  base?: string
  /**
   * The mechanical rules going, or last gone, at this run: an agent pipe's exit (with the summary
   * its offer carries) or a mechanical pipe's whole run (planning/pipeline-build.md, chunk 5).
   */
  procedure?: RunProcedure
  /** Failures handed back to the agent, per rule, until this pipe's approval of the unit lands (escalation's count). */
  failures?: Record<string, number>
  /** Rules whose count reached `escalateAfter`: the run asked you. */
  escalated?: string[]
  /** Your overrides: each rule counts as passed until the approval lands, which records them as trailers. */
  overrides?: { rule: string; reason: string }[]
  /** Why it couldn't start (its pipe.md has errors, say); failed with this, and Retry starts it again. */
  problem?: string
  /**
   * Waiting for your Accept: what it offered (planning/pipeline-build.md, Approvals: commits with
   * trailers). `commit` is the approval as it would land on `base`, the branch's tip when it was
   * offered, kept under `refs/b-aide/offers/` for the approval view; Accept lands it again on the
   * tip as it is then.
   */
  offer?: { summary: string; commit: string | null; base: string; at: string }
}

/** One step of a mechanical rule, as it ran. Its shape is the publish procedure's (`shared/api-types.ts`). */
export type RunStep = ProcedureStep

/** Mechanical rules in the order they run, each with its steps. */
export type RunProcedure = {
  /** At an agent pipe's exit, or a mechanical pipe's own work. */
  at: 'exit' | 'pipe'
  /** At an exit: the summary the agent offered with. */
  summary?: string
  base: string
  changed: string[]
  rules: { name: string; steps: RunStep[]; overridden?: string }[]
  /** Rules left out because the change touched none of their `paths:`. */
  notMatched: string[]
}

export const runKey = (pipe: string, unit: string) => `${unit}:${pipe}`

/** A task of an approved plan, until the build stage runs it. */
export type TaskRecord = { id: string; plan: string; root: string; status: 'queued'; queuedAt: string }

export type ProjectState = {
  worktrees: Record<string, WorktreeRecord>
  sessions: Record<string, SessionRecord>
  /** The session that holds each node's Dialogue, by node ID. */
  dialogueSessions: Record<string, string>
  /** Runs going or halted, by what they're for (node, task or fix ID). */
  runs: Record<string, LiveRun>
  /** Drafts of new roots (planning/language.md, A new root): this machine only. */
  drafts: { id: string; parent: string | null; title: string; publish: string }[]
  /** Files B-aide wrote in a worktree and hasn't committed yet, per worktree path, so hand edits can be told apart. */
  pending: Record<string, string[]>
  /** Build plans by target node ID. */
  plans: Record<string, PlanRecord>
  /** Tasks of approved plans, by task ID. */
  tasks: Record<string, TaskRecord>
  /** Runs of pipes, by `runKey(pipe, unit)`. */
  pipeRuns: Record<string, PipeRunRecord>
}

const empty = (): ProjectState => ({ worktrees: {}, sessions: {}, dialogueSessions: {}, runs: {}, drafts: [], pending: {}, plans: {}, tasks: {}, pipeRuns: {} })

const cache = new Map<string, ProjectState>()

export const projectFolder = (dir: string) => path.join(configDir, 'projects', projectKey(dir))
const stateFile = (dir: string) => path.join(projectFolder(dir), 'state.json')

export function readState(dir: string): ProjectState {
  const key = projectKey(dir)
  const cached = cache.get(key)
  if (cached) return cached
  let state: ProjectState
  try {
    state = { ...empty(), ...(JSON.parse(readFileSync(stateFile(dir), 'utf8')) as Partial<ProjectState>) }
  } catch {
    state = empty()
  }
  cache.set(key, state)
  return state
}

/** Changes the state and writes it. The process is single-threaded, so this is the only lock. */
export function updateState<T>(dir: string, change: (state: ProjectState) => T): T {
  const state = readState(dir)
  const result = change(state)
  writeJsonAtomic(stateFile(dir), state)
  return result
}

/**
 * Runs left mid-flight when B-aide last stopped: no process is attached any more, so each becomes
 * a failed run you can Retry (planning/agents.md, When a run fails).
 */
export function markInterruptedRuns(dir: string) {
  updateState(dir, (state) => {
    for (const run of Object.values(state.runs)) {
      if (run.halt) continue
      run.halt = 'failed'
      run.failure = { reason: 'crash', detail: 'B-aide stopped while it was running', output: '' }
    }
    // A pipe's run marked running with no process record left: failed too, for your Retry
    for (const [key, run] of Object.entries(state.pipeRuns)) if (run.status === 'running' && !state.runs[key]) run.status = 'failed'
  })
}
