/** Types shared by the local API (`server/`) and the app (`src/`). Keep this file free of Node or DOM imports. */

export type AuthStatus = {
  loggedIn: boolean
  authMethod?: string
  email?: string
  orgName?: string
  subscriptionType?: string
}

export type Status = {
  cli: { path: string | null; version: string | null }
  auth: AuthStatus | null
  project: { dir: string; exists: boolean; hasEnv: boolean } | null
  /** Recently chosen project folders that still exist, newest first. */
  recentDirs: string[]
  /** Every project folder ever added that still exists, in the order added. `name` is the folder's name. */
  projects: ProjectRef[]
  /** Everything B-aide needs is in place; otherwise the app sends you to /setup. */
  ready: boolean
}

export type ProjectRef = { dir: string; name: string }

/** One of the checks a folder must pass before it can be set up (planning/language.md, Setting up a repo). */
export type ProjectCheck = {
  id: 'repo' | 'git-version' | 'no-b-aide-branches'
  label: string
  ok: boolean
  /** What to do when it fails. */
  fix: string
}

/** What B-aide reads from a project folder to set it up. All of it read-only. */
export type ProjectInspection = {
  dir: string
  /** Local branches, and the one checked out (`null` when detached or there's no commit). */
  branches: string[]
  currentBranch: string | null
  /** The lockfiles found (repo-relative) and the setup command they suggest; `''` when there are none. */
  lockfiles: string[]
  suggestedSetupCommand: string
  /** Env files git ignores, copied into every worktree. Repo-relative. */
  envFiles: string[]
  checks: ProjectCheck[]
  /** `b-aide/` already exists on the complete branch, so Set up has nothing to write. */
  setUp: boolean
}

/**
 * The three ways root endeavors are grouped in the sidebar. `planned` and `working` are the
 * root's stored lifecycle; `complete` means it has been signed off into the complete branch.
 */
export type EndeavorStatus = 'planned' | 'working' | 'complete'

/** The stage an endeavor is in, when one is under way. See planning/agents.md. */
/** `sign-off` is the root's alone: everything built, waiting for you to press Sign off (or preparing for it). */
export type EndeavorStage = 'dialogue' | 'scoping' | 'building' | 'reviewing' | 'sign-off' | 'publishing'

/** A node's state as worked out from its files and git (planning/language.md, Concepts). */
export type NodeState = 'open' | 'sectioned' | 'discussing' | 'solved' | 'reopened' | 'built' | 'stale'

/**
 * Why a run is stopped short of finishing (planning/agents.md, When a run fails):
 * - `paused`: the account hit its usage limit. Not a failure; code brings it back when the limit
 *   resets, so `acting` stays true and nothing waits on you.
 * - `failed`: it hit its turn limit, or failed again after its automatic retry. `acting` is
 *   false and it waits on your Retry.
 */
export type RunHalt = 'paused' | 'failed'

/**
 * What an endeavor's status pill shows: its stage if one is under way, otherwise its node
 * state. `acting` is true while an agent is running for it; `halt` when that run is paused or failed.
 */
export type EndeavorActivity = { stage: EndeavorStage | null; state: NodeState; acting: boolean; halt?: RunHalt }

/**
 * Live figures for a running agent (planning/agents.md, Measuring and tuning). `resumesAt`
 * (ISO time) while it's paused on the usage limit: when the limit resets.
 */
export type RunStats = { calls: number; contextTokens: number; costUsd: number; turns: number; maxTurns: number; resumesAt?: string }

/** Why a run failed, and the end of its output, for the card's failure view. */
export type RunFailure = {
  reason: 'turn-limit' | 'crash' | 'context-full'
  /** What happened, as a clause code writes: "it reached its 150-turn limit partway through task 1". */
  detail: string
  /** The last lines of the run's output. */
  output: string
}

/**
 * A review command running at a task's `submit` (or while sign-off prepares). `startedAt` (ms
 * since the epoch) while running; `seconds` once finished.
 */
export type CheckRun = { rule: string; status: 'waiting' | 'running' | 'passed' | 'failed'; startedAt?: number; seconds?: number; output?: string }
