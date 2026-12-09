/** Types shared by the local API (`server/`) and the app (`src/`). Keep this file free of Node or DOM imports. */

import type { NodeStrip, PipeStart, PipelineSnapshot, RootPill } from './node-state'
export type { NodeStrip, PipeStart, PipelineSnapshot, RootPill, Segment, SegmentState, WaitingFor, WaitingItem } from './node-state'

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

/** What Set up did: started a repository or not, and the `Instantiate B-aide` commit (`null` when nothing was missing). */
export type SetUpResult = { initialized: boolean; commit: string | null; branch: string; status: Status }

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
  /** The folder isn't a git repository: Set up runs `git init` on `main` and commits what's there first. */
  willInit: boolean
  /** The setup command committed in `b-aide/settings.json` on the complete branch; `''` when none. */
  committedSetupCommand: string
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
 * One row of a project's endeavor sidebar (planning/language.md, Folders): a folder you made, or
 * a root endeavor. The whole layout is a flat list in display order, each entry naming its
 * parent folder (`null` at the top level). It's kept in `layout.json` on the project's own
 * `b-aide/_layout` branch, so it syncs through the remote without a commit on `complete`, and a
 * move only rewrites that file: no endeavor file ever moves. A root's title comes from its file.
 */
export type LayoutEntry = { id: string; parent: string | null } & ({ kind: 'folder'; name: string } | { kind: 'endeavor' })

/** The stage an endeavor is in, when one is under way. See planning/agents.md. */
/** `sign-off` is the root's alone: everything built, waiting for you to press Sign off (or preparing for it). */
export type EndeavorStage = 'dialogue' | 'scoping' | 'building' | 'reviewing' | 'sign-off' | 'publishing'

/**
 * Where a signed-off root's publish procedure is, for its pill (root only):
 * - `running`: a `run` step is going (stage `publishing`, acting).
 * - `confirm`: waiting at a `confirm` step for your Continue.
 * - `stopped`: a step failed; waiting for Retry step, Skip step or Abort.
 * - `aborted`: you aborted it. Signed off and not shipped, until Publish again, Mark shipped, or a
 *   later root's procedure carries it.
 * `step` is the step the procedure is at, counting from its first (the merge, after Sign off).
 */
export type PublishPlace = { at: 'running' | 'confirm' | 'stopped' | 'aborted'; step?: number }

/**
 * Why a run is stopped short of finishing (planning/agents.md, When a run fails):
 * - `paused`: the account hit its usage limit. Not a failure; code brings it back when the limit
 *   resets, so `acting` stays true and nothing waits on you.
 * - `failed`: it hit its turn limit, or failed again after its automatic retry. `acting` is
 *   false and it waits on your Retry.
 */
export type RunHalt = 'paused' | 'failed'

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
 * One step of a publish procedure. Step 1 is the sign-off merge (`merge`, B-aide's own) when Sign
 * off started it, and left out for Publish again; the rest are the rule's.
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
  /** The publish rule it runs (the root's publish kind), and that rule's description. */
  kind: string
  description: string
  /** Started by Sign off (with the merge as step 1), or by Publish again on an aborted root. */
  startedBy: 'sign-off' | 'publish-again'
  /** The commit its steps work on: the sign-off commit, or complete's tip for Publish again. */
  startCommit: string
  steps: ProcedureStep[]
  /** Everything on `complete` at the start commit that no finished procedure has carried yet: what finishing it ships. */
  ships: Carried[]
  /** Set once it ended: finished (it shipped) or aborted, and when (ISO). */
  ended?: { how: 'finished' | 'aborted'; at: string }
}

/**
 * Something on `complete` that no finished procedure has carried yet, so the next one that pushes
 * ships it too (planning/agents.md, Publish: git still decides what a push carries): a root signed
 * off and not shipped, an accepted rule change, or a commit you made on `complete` by hand.
 * `note` says where a root is ("paused at step 3", "aborted").
 */
export type Carried = { kind: 'endeavor' | 'rule change' | 'commit'; title: string; note?: string; commit?: string }

/**
 * How an aborted root came to be shipped without its own procedure finishing: carried by a later
 * root's finished procedure, or Mark shipped (by you, by hand). `at` is ISO.
 */
export type ShippedOtherwise = { how: 'carried'; root: string; procedure: string; at: string } | { how: 'by-hand'; at: string }

/**
 * A build plan, `<id>.build.md`, as the card shows it (planning/agents.md, Scoping session: the
 * plan file). Code renders the file from `submit_plan` and parses it back; `order` is rendered,
 * never parsed. `versions` are the revision rounds, oldest first.
 */
export type BuildPlan = {
  id: string
  title: string
  /** The endeavor's summary, copied by code. */
  goal: string
  /** The scoping session's one to three sentences on how it split the work. */
  approach: string
  /** Which tasks start at once, and what each waiting task waits for and why. */
  order: string[]
  tasks: PlanTask[]
  versions: PlanVersion[]
}

/** One task's entry. `n` is its ID's number, which continues after a cancelled build (tasks 4 to 6). */
export type PlanTask = {
  id: string
  n: number
  builds: { id: string; title: string }[]
  files: string[]
  rules: string[]
  /** Derived by code from its rules. */
  tools: string[]
  /** Task numbers it comes after, only when the session set it. */
  after?: number[]
  goal: string
  reuse: { path: string; use: string }[]
  done: string
  /** Fields the latest round changed, for the "changed" tag: `'added'` for a new task. */
  changed?: string[]
  /** Runtime, once Build plan is pressed: where this task's build is. Not in the file. */
  run?: TaskRun
}

/**
 * Where a task's build is (B-aide's task state, not the plan file):
 * - `waiting`: not started; `waitingFor` says on what ("task 1", "Ledger entries to be built").
 * - `building`: its session is running, since `startedAt` (ms since the epoch).
 * - `checking`: the review commands at its `submit`.
 * - `merged`: done, in `seconds`.
 * - `failed`: its run failed (Retry); `stopped`: you stopped it (Retry); `escalated`: a rule
 *   failed three times and waits on you (Override or Change rule).
 * Each task's actions are on its own row, not the card's (decided 2026-12-03).
 */
export type TaskRun = {
  status: 'waiting' | 'building' | 'checking' | 'merged' | 'failed' | 'stopped' | 'escalated'
  waitingFor?: string
  startedAt?: number
  seconds?: number
  stats?: RunStats
  checks?: CheckRun[]
  failure?: RunFailure
  /** Escalated: which rule, in a sentence. */
  escalation?: string
  /** The task's review log: one round per review session, oldest first. */
  reviews?: ReviewRound[]
}

/**
 * One review session on a task (planning/agents.md, Review session): the commit it reviewed and
 * a verdict per selected agent review rule. Code keeps every round, so the log shows a problem
 * being fixed, and where a rule was suggested.
 */
export type ReviewRound = { commit: string; verdicts: ReviewVerdict[] }

/** `verdict(rule, pass, problems?, suggest_rule?)`, as code records it. */
export type ReviewVerdict = { rule: string; pass: boolean; problems?: ReviewProblem[]; suggestion?: RuleSuggestion }

export type ReviewProblem = { file: string; line?: number; what: string; fix: string }

/**
 * A review session's `suggest_rule`: change the rule `name` of `type`, or add a new one when
 * `name` is left out. `state` is code's: `open` until you act; `accepted` while the legislator has
 * it (Cancel on the rule page puts it back to `open`); `done` once its change is saved;
 * `declined` when you Dismiss it, kept so the per-rule log shows it.
 */
export type RuleSuggestion = { id: string; type: 'build' | 'review'; name?: string; proposal: string; state: 'open' | 'accepted' | 'done' | 'declined' }

/**
 * One revision round: what prompted it (your feedback, or a line code writes such as "Answers
 * changed: Refund API"), the session's response, and what changed, computed by code.
 */
export type PlanVersion = { from: number; to: number; feedback?: string; prompt?: string; response?: string; changes: string[] }

/**
 * One agent's evidence for the Usage view (planning/agents.md, Measuring and tuning), worked out
 * from `~/.b-aide/usage.jsonl` over the runs made with its current settings (since `since`, when
 * they took effect). `before` is the same figures for the settings before those, when there were
 * any. `flags` are code's reasons to look at a setting; you decide.
 */
export type AgentUsage = {
  agent: string
  /** When the current settings took effect (ISO); `null` if they're the defaults and never changed. */
  since: string | null
  runs: number
  /** `limit` is the typical turn limit those runs had (it grows with nodes or rules). */
  turns: { median: number; p90: number; limit: number; hitLimit: number }
  costUsd: { median: number; total: number }
  /** The median first call's context size: what a run starts with. */
  startupTokens: number
  outcomes: { success: number; turnLimit: number; crash: number; contextFull: number; usageLimit: number; stopped: number }
  /** How runs came back after a wait: started fresh, resumed warm (and how many of those hit the cache), resumed small, or Retry. */
  comingBack: { fresh: number; warm: number; warmHits: number; small: number; retry: number }
  before?: { settings: string; runs: number; costMedianUsd: number; p90Turns: number; hitLimit: number }
  flags: UsageFlag[]
}

/** A reason code gives to look at a setting, said as what it saw and what to consider. */
export type UsageFlag = { setting: 'model' | 'maxTurns' | 'comingBack'; text: string }

/**
 * What an endeavor has cost so far (planning/agents.md, What the UI shows: an endeavor's stats),
 * this node and every node under it: by agent, and by task with the outcomes code already keeps
 * (submits until it passed, review rounds, escalations). Rule changes it prompted count under
 * the legislator.
 */
export type EndeavorCost = {
  totalUsd: number
  runs: number
  /** Nodes under this one that the figures include. */
  nodesBelow: number
  byAgent: { agent: string; runs: number; turns: number; costUsd: number }[]
  byTask: { id: string; label: string; runs: number; submits: number; reviewRounds: number; escalations: number; costUsd: number }[]
}

/**
 * What `/api/events` says changed, so the app refetches it: a project's sidebar (roots, layout,
 * drafts), or one root endeavor (any node in it, its Dialogues, its runs).
 */
export type AppEvent = { type: 'project'; project: string } | { type: 'endeavor'; project: string; root: string }

/** One turn of a Dialogue as its file holds it: who spoke, their text, and a Claude turn's Findings. */
export type DialogueTurn = { who: 'you' | 'claude' | 'code'; name: string; text: string; findings?: string }

/** A publish rule as the new-root picker lists it. */
export type PublishRuleRef = { name: string; description: string }

/** A new root before its first message: this machine only (planning/language.md, A new root). */
export type DraftEntry = { id: string; parent: string | null; kind: 'draft'; title: string; publish: string }

/** A root as the sidebar shows it: its pill says where the whole tree is (`null` without a readable pipeline). */
export type RootSummary = { id: string; title: string; summary: string; pill: RootPill | null; pipeNames: Record<string, string>; acting: boolean; worktree: { path: string; port: number } | null }

/** A project's sidebar: the layout, its roots, this machine's drafts, and the publish kinds to pick from. */
export type ProjectEndeavors = { layout: LayoutEntry[]; roots: RootSummary[]; drafts: DraftEntry[]; publishRules: PublishRuleRef[] }

/** A node in the tree map or a child card. */
/** `strip` is `null` when the root has no readable pipeline. */
export type NodeSummary = { id: string; parentId: string | null; title: string; summary: string; strip: NodeStrip | null }

/** A failed or halted run's last word, for the card. */
export type RunView = { stats: RunStats; halt?: RunHalt; failure?: RunFailure; agent: string; startedAt: string }

/**
 * What the card offers for scoping (planning/agents.md, Before it starts): Plan build (`revises`
 * when an earlier plan that never finished building is revised rather than started over), Build
 * plan on a waiting plan, or why Plan build isn't available, which the card shows instead.
 */
export type PlanAction = { kind: 'plan-build'; revises: boolean } | { kind: 'build-plan' } | { kind: 'blocked'; reason: string }

/** A pipe's run on a unit, as the card shows it; `offer` while it waits for your Accept. */
export type PipeRunView = {
  pipe: string
  unit: string
  /** An agent pipe or a mechanical one: which actions a failed or confirm step offers. */
  kind: 'agent' | 'mechanical'
  status: 'running' | 'waiting' | 'paused' | 'failed'
  waitingFor?: 'accept' | 'reply' | 'continue'
  pausedOn?: string
  offer?: { summary: string; commit: string | null }
  /** Its mechanical rules' steps, going or last gone: at an agent pipe's exit, or a mechanical pipe's run. */
  procedure?: { at: 'exit' | 'pipe'; rules: { name: string; steps: ProcedureStep[]; overridden?: string }[]; notMatched: string[] }
  /** Rules that reached escalateAfter and aren't overridden: each can be overridden from the card. */
  escalated?: string[]
  /** Why it couldn't start. */
  problem?: string
}

/** One file's change: its path, line counts and unified diff (from its first `@@`). */
export type FileDiff = { path: string; added: number; removed: number; diff: string }

/**
 * The approval view, for a run waiting for your Accept: its manifest (`summary`), the approval as
 * it would land (`commit`, `null` when the artifact is unchanged and approving makes no commit)
 * with its diff against `base`, and the same files against this pipe's previous accepted
 * approval of the unit, when there is one.
 */
export type ApprovalView = {
  pipe: string
  pipeName: string
  unit: string
  /** The unit's top node's title. */
  title: string
  summary: string
  offeredAt: string
  commit: string | null
  base: string
  changes: FileDiff[]
  previous: { commit: string; subject: string; at: string; changes: FileDiff[] } | null
}

/** Everything the work pane shows for one endeavor. */
export type EndeavorView = {
  id: string
  root: string
  title: string
  explanation: string
  answer: string | null
  dependsOn: { id: string; title: string }[]
  /** Its root's pipeline snapshot, or `null` with `pipelineProblem` saying why. */
  pipeline: PipelineSnapshot | null
  pipelineProblem?: string
  /** Where this node is in it (planning/conceptual/pipeline.md, Where a node is). */
  strip: NodeStrip | null
  /** Its root's pill. */
  pill: RootPill | null
  /** Every unit a pipe could start on that this node is in, with its wait, batch, context and overlap. */
  starts: PipeStart[]
  /** Root first, this node's parent last. */
  ancestors: { id: string; title: string }[]
  /** Every node of its root, for the tree map and the child cards. */
  nodes: NodeSummary[]
  /** The conversations of runs on units whose top is this node (`<unit>.<pipe>.dialogue.md`), in pipe order. */
  conversations: { pipe: string; unit: string; turns: DialogueTurn[] }[]
  /** The run on this node the card acts on: one waiting on you first, then one going, failed or paused (earliest pipe first). */
  pipeRun: PipeRunView | null
  run: RunView | null
  /** Messages you sent while its agent was running, delivered when it finishes its turn. */
  queued: string[]
  /** Root only: its publish kind. */
  publish?: string
  /** The root's endeavor worktree, for the terminal and file links. */
  worktree: { path: string; port: number } | null
  /** Its build plan, while it's scoped, waits for Build plan, or builds; `null` when there's none. */
  plan: BuildPlan | null
  /** Plan build, Build plan, or why not; `null` when there's nothing to say (it's in Dialogue, or being scoped). */
  planAction: PlanAction | null
}
