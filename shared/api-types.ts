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

/**
 * A node's state as worked out from its files and git (planning/language.md, Concepts). The root
 * has two more once everything is built (How a root ends): `signed-off`, merged into `complete`;
 * `shipped`, a finished publish procedure started from a commit that contains it.
 */
export type NodeState = 'open' | 'sectioned' | 'discussing' | 'solved' | 'reopened' | 'built' | 'stale' | 'signed-off' | 'shipped'

/**
 * Where a signed-off root's publish procedure is, for its pill (root only):
 * - `running`: a `run` step is going (stage `publishing`, acting).
 * - `confirm`: waiting at a `confirm` step for your Continue.
 * - `stopped`: a step failed; waiting for Retry step, Skip step or Abort.
 * - `aborted`: you aborted it. Signed off and not shipped; it waits under the project's Publish.
 * - `ship-later`: signed off with Ship later, so nothing ran; it waits the same way.
 * `step` is the step the procedure is at, counting the merge as 1.
 */
export type PublishPlace = { at: 'running' | 'confirm' | 'stopped' | 'aborted' | 'ship-later'; step?: number }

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
export type EndeavorActivity = { stage: EndeavorStage | null; state: NodeState; acting: boolean; halt?: RunHalt; publish?: PublishPlace }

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

/**
 * One step of a publish procedure. Step 1 is always the sign-off merge (`merge`, B-aide's own),
 * left out when the project's Publish control started it; the rest are the rule's.
 * - `pending`: not reached yet. `running`: a `run` step going, since `startedAt` (ms since the epoch).
 * - `waiting`: a `confirm` step waiting for your Continue.
 * - `done`, `skipped` (you skipped it after a failure), `failed`.
 */
export type ProcedureStep = {
  kind: 'merge' | 'run' | 'confirm'
  text: string
  status: 'pending' | 'running' | 'waiting' | 'done' | 'skipped' | 'failed'
  startedAt?: number
  seconds?: number
  /** Failed: its exit code, or why code failed it ("complete moved while this step ran"). */
  failure?: string
  /** Failed: the last ~40 lines of its output. */
  output?: string
  /** Failed or running: where its whole output is, kept while the procedure is open. */
  outputPath?: string
}

/** A publish procedure (planning/agents.md, Publish): a publish rule's steps run on `complete`. */
export type Procedure = {
  id: string
  /** The publish rule it runs, and that rule's description; `null` for Ship later, where only the merge runs. */
  kind: string | null
  description: string
  /** Started by Sign off (with the merge as step 1), or by the project's Publish control. */
  startedBy: 'sign-off' | 'publish'
  /** The commit its steps work on: the sign-off commit, or complete's tip. */
  startCommit: string
  steps: ProcedureStep[]
  /** Every endeavor signed off at or before the start commit and not yet shipped: what finishing it ships. */
  ships: string[]
  /** Set once it ended: finished (it shipped) or aborted, and when (ISO). */
  ended?: { how: 'finished' | 'aborted'; at: string }
}
