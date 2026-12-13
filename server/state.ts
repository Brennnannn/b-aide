import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { LegislatorTurn, PlumberTurn, ProcedureStep, RuleSuggestion } from '../shared/api-types'
import type { PipeDraft } from '../shared/pipe-draft'
import type { RuleDraft } from '../shared/rule-draft'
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
/** Which agent a session is: a pipe's run, or one of the agents that aren't pipes. */
export type SessionAgent = 'pipe' | 'review' | 'legislator' | 'plumber'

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
 * A run of a pipe on a unit, by `runKey(pipe, unit)` (planning/pipeline-build.md, chunk 2): the
 * program state a node's strip adds to its approvals, written by the pipe runner
 * (`server/pipeline/runner.ts`). Its live figures are in `runs` under the same key while a
 * process goes; there a failed run's `halt` wins over `status`.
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
  /**
   * Paused on a concern it threw (planning/pipeline-build.md, chunk 7): the target pipe, the units
   * it runs on to settle it, the nodes named, the reason, and the endeavor tip when it was thrown
   * (what changed is diffed from there). `input`: it brought its own input and names no node.
   */
  concern?: { pipe: string; units: string[]; nodes: string[]; reason: string; at: string; input?: boolean }
  /** Concerns this run threw, per target pipe, until its approval lands (escalation's count, chunk 7). */
  concerns?: Record<string, number>
  /** The worktree it works in, when it isn't its unit's own: a redo beside a paused thrower (`<unit>+<pipe>`). */
  space?: string
  /** A redo after a concern: an unchanged artifact lands without your Accept. */
  redo?: boolean
  /** A run on a concern's own input (a fix, or your words on a Decline): its approval names no node. */
  input?: boolean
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
  /** The pipe version its session's system text was built from: the last commit on `complete` that changed `b-aide/pipes/<id>/` (chunk 11). */
  pipeVersion?: string
  /** Why it couldn't start (its pipe.md has errors, say); failed with this, and Retry starts it again. */
  problem?: string
  /**
   * Waiting for your Accept: what it offered (planning/pipeline-build.md, Approvals: commits with
   * trailers). `commit` is the approval as it would land on `base`, the branch's tip when it was
   * offered, kept under `refs/b-aide/offers/` for the approval view; Accept lands it again on the
   * tip as it is then.
   */
  offer?: { summary: string; commit: string | null; base: string; at: string }
  /**
   * Sign-off (planning/pipeline-build.md, chunk 8): the tips it prepared from, `complete`'s and
   * the endeavor branch's. Accept lands only if neither has moved; otherwise it prepares again.
   */
  prepared?: { complete: string; endeavor: string; at: string; conflict?: string[]; guarded?: string[] }
  /** A run on a fix concern that started at Sign-off (passed on or not): it works with `complete` merged in. */
  fromSignOff?: boolean
  /** The `complete` commit its worktree merged in; its approval lands with it as a second parent. */
  mergedComplete?: string
}

/** One step of a mechanical rule, as it ran. Its shape is the publish procedure's (`shared/api-types.ts`). */
export type RunStep = ProcedureStep

/** Mechanical rules in the order they run, each with its steps. */
export type RunProcedure = {
  /** At an agent pipe's exit, a mechanical pipe's own work, or Sign-off's checks (every rule runs, as at an exit). */
  at: 'exit' | 'pipe' | 'sign-off'
  /** At an exit: the summary the agent offered with. */
  summary?: string
  base: string
  changed: string[]
  rules: { name: string; steps: RunStep[]; overridden?: string }[]
  /** Rules left out because the change touched none of their `paths:`. */
  notMatched: string[]
}

export const runKey = (pipe: string, unit: string) => `${unit}:${pipe}`

export type ProjectState = {
  worktrees: Record<string, WorktreeRecord>
  sessions: Record<string, SessionRecord>
  /** The session that holds each node's Dialogue, by node ID. */
  dialogueSessions: Record<string, string>
  /** Runs going or halted, by what they're for (node, task or fix ID). */
  runs: Record<string, LiveRun>
  /** Drafts of new roots (planning/language.md, A new root): this machine only. */
  drafts: { id: string; parent: string | null; title: string; pipeline: string }[]
  /** Files B-aide wrote in a worktree and hasn't committed yet, per worktree path, so hand edits can be told apart. */
  pending: Record<string, string[]>
  /** Runs of pipes, by `runKey(pipe, unit)`. */
  pipeRuns: Record<string, PipeRunRecord>
  /** Open rule changes with the legislator, by change ID (planning/pipeline-build.md, chunk 9). */
  ruleChanges: Record<string, RuleChangeRecord>
  /** Open changes to pipes, the plumber's (planning/pipeline-build.md, chunk 11). */
  pipeChanges: Record<string, PipeChangeRecord>
  /** Runs' `suggest_change` suggestions, until you act on them. */
  suggestions: RuleSuggestion[]
}

/**
 * One open change to a rule (decided 2026-12-10, chunk 9): the legislator works in `worktree`, a
 * worktree detached at `complete`'s tip (for your own rules, a plain folder), and the draft is
 * the files under the rule's folder there. Kept until Save or Cancel.
 */
export type RuleChangeRecord = {
  id: string
  /** The rule it changes as it's named on `complete` (or in `~/.b-aide/rules/`), or `null` for a new rule. */
  rule: string | null
  /** The draft's folder name now: the rule's name as written. */
  name: string
  worktree: string
  /** The `complete` commit the draft was taken in from; Save refuses if the rule changed on `complete` since. */
  base: string | null
  deleting?: boolean
  /** A new rule's draft before it has a name (so no folder yet). */
  unnamed?: RuleDraft
  turns: LegislatorTurn[]
  /** The draft as the legislator last saw it (the end of its last turn): your edits since go in front of your next message. */
  seen: RuleDraft | null
  /** The draft when its turn began, for the fields that turn changed. */
  before?: RuleDraft | null
  started?:
    | { kind: 'escalation'; project: string; pipe: string; unit: string; root: string; node: string; label: string; material: string }
    | { kind: 'suggestion'; project: string; suggestion: string; root: string; node: string; label: string; material: string }
  createdAt: string
}

/**
 * One open change to a pipe (decided 2026-12-10, chunk 11): the plumber works in `worktree`, a
 * worktree detached at `complete`'s tip, and the draft is the files under `b-aide/pipes/<folder>/`
 * there, plus `mine`, your rules ticked for it. Kept until Save or Cancel.
 */
export type PipeChangeRecord = {
  id: string
  /** The pipe it changes, by ID, or `null` for a new pipe. */
  pipe: string | null
  /** The draft's folder: the pipe's ID, or a new pipe's ID as its name makes it (`''` before it has one). */
  folder: string
  worktree: string
  /** The pipes folder in the worktree: `pipes` in your library; `b-aide/pipes` (the default) in a project. */
  pipesDir?: string
  /** The `complete` commit the draft was taken in from; Save refuses if the pipe changed on `complete` since. */
  base: string | null
  /** Your rules ticked on the page, written to attachments.json at Save. */
  mine: string[]
  /** A new pipe's draft before it has a name (so no folder yet). */
  unnamed?: PipeDraft
  turns: PlumberTurn[]
  seen: PipeDraft | null
  before?: PipeDraft | null
  started?:
    | { kind: 'escalation'; project: string; pipe: string; unit: string; root: string; node: string; label: string; material: string; snapshot: string }
    | { kind: 'suggestion'; project: string; suggestion: string; root: string; node: string; label: string; material: string; snapshot: string }
  createdAt: string
}

const empty = (): ProjectState => ({ worktrees: {}, sessions: {}, dialogueSessions: {}, runs: {}, drafts: [], pending: {}, pipeRuns: {}, ruleChanges: {}, pipeChanges: {}, suggestions: [] })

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
