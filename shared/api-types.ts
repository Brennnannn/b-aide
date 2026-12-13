/** Types shared by the local API (`server/`) and the app (`src/`). Keep this file free of Node or DOM imports. */

import type { RuleDraft, RuleField, RuleKind } from './rule-draft'
import type { PipeDraft, PipeField } from './pipe-draft'
import type { NodeStrip, PipeStart, PipelineSnapshot, RootPill } from './node-state'
import type { Pipe, Pipeline, Problem } from './pipeline'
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
  /** Your library's folder (`~/.b-aide/`): the "project" its Pipes and Pipelines pages read. */
  library: string
}

export type ProjectRef = { dir: string; name: string }

/** Your library (`~/.b-aide/` as a git repo, chunk 12) as Settings shows it. */
export type LibraryStatus = {
  dir: string
  remote: string | null
  /** Commits here the remote lacks, and the other way, as of the last fetch; `null` with no remote or no remote `main`. */
  ahead: number | null
  behind: number | null
  /** The library's last commit, `<short hash> <subject>`. */
  head: string | null
  /** What the last pull or Sync did, this launch. */
  last: { at: string; ok: boolean; message: string } | null
}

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

/** Settings > Agents' figures (chunk 11): the legislator and the plumber, then each project's pipes, from `usage.jsonl`. */
export type UsageView = {
  agents: { legislator: AgentUsage; plumber: AgentUsage }
  projects: {
    project: string
    label: string
    pipes: { id: string; name: string; kind: Pipe['kind']; model: string; effort: string; maxTurns: { base: number; perNode: number; cap: number } | null; color: string | null; icon: string | null; usage: AgentUsage | null }[]
  }[]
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
export type AppEvent = { type: 'project'; project: string } | { type: 'endeavor'; project: string; root: string } | { type: 'rules'; scope: string } | { type: 'pipes'; project: string } | { type: 'library' }

/** One turn of a Dialogue as its file holds it: who spoke, their text, and a Claude turn's Findings. */
export type DialogueTurn = { who: 'you' | 'claude' | 'code'; name: string; text: string; findings?: string }

/**
 * A pipeline as the new-root picker lists it (planning/conceptual/pipeline.md, Publish kinds become
 * pipelines): the default is preselected; one with Save-check errors can't be picked (`problem` says why).
 */
export type PipelineRef = { id: string; name: string; default: boolean; problem?: string }

/**
 * The Pipelines tab's page for one project (planning/pipeline-build.md, chunk 10): its pipelines
 * by name, each with `base` (its file's blob on `complete`, sent back with Save so a change made
 * since refuses it) and its problems; every pipe a row can reference; project-wide problems.
 */
export type PipelinesView = {
  project: string
  label: string
  completeBranch: string
  pipelines: (Pipeline & { base: string | null; problems: Problem[]; link: LibraryLink | null })[]
  pipes: { id: string; name: string; kind: Pipe['kind']; problems: string[] }[]
  problems: Problem[]
  /** This page is your library's. */
  library: boolean
}

/** A new root before its first message: this machine only (planning/language.md, A new root). */
export type DraftEntry = { id: string; parent: string | null; kind: 'draft'; title: string; pipeline: string }

/** A root as the sidebar shows it: its pill says where the whole tree is (`null` without a readable pipeline). */
export type RootSummary = { id: string; title: string; summary: string; pill: RootPill | null; pipeNames: Record<string, string>; acting: boolean; worktree: { path: string; port: number } | null }

/** A project's sidebar: the layout, its roots, this machine's drafts, and the pipelines a new root can pick. */
export type ProjectEndeavors = {
  layout: LayoutEntry[]
  roots: RootSummary[]
  drafts: DraftEntry[]
  pipelines: PipelineRef[]
  /** Your library's pipelines this project has no copy of: picking one copies it in (chunk 12). */
  libraryPipelines: PipelineRef[]
}

/**
 * A run's suggestion (planning/conceptual/pipeline.md, The routes in: `suggest_change` replaces
 * `suggest_rule`): change the rule or pipe `name`, or add a new rule when `name` is left out.
 * Kept in program state until you act, on the card of the unit's top node. `open` until you act;
 * `accepted` while the legislator has it; `done` once its change is saved; `declined` when you
 * Dismiss it. Accepting a pipe suggestion comes with the plumber (chunk 11).
 */
export type RuleSuggestion = {
  id: string
  kind: 'rule' | 'pipe'
  name?: string
  proposal: string
  pipe: string
  unit: string
  state: 'open' | 'accepted' | 'done' | 'declined'
  at: string
  /** The legislator's change it opened, while accepted. */
  change?: string
}

/** A node in the tree map or a child card. */
/** `strip` is `null` when the root has no readable pipeline. */
export type NodeSummary = { id: string; parentId: string | null; title: string; summary: string; strip: NodeStrip | null }

/** A failed or halted run's last word, for the card. */
export type RunView = { stats: RunStats; halt?: RunHalt; failure?: RunFailure; agent: string; startedAt: string }

/** A pipe's run on a unit, as the card shows it; `offer` while it waits for your Accept. */
export type PipeRunView = {
  pipe: string
  unit: string
  /** An agent pipe, a mechanical one, or Sign-off: which actions a failed or confirm step offers. */
  kind: 'agent' | 'mechanical' | 'sign-off'
  status: 'running' | 'waiting' | 'paused' | 'failed'
  waitingFor?: 'accept' | 'reply' | 'continue'
  pausedOn?: string
  offer?: { summary: string; commit: string | null }
  /** Its mechanical rules' steps, going or last gone: at an agent pipe's exit, or a mechanical pipe's run. */
  procedure?: { at: 'exit' | 'pipe' | 'sign-off'; rules: { name: string; steps: ProcedureStep[]; overridden?: string }[]; notMatched: string[] }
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
  /** The pipe version the run's session was built from (chunk 11). */
  pipeVersion?: string
  changes: FileDiff[]
  previous: { commit: string; subject: string; at: string; changes: FileDiff[] } | null
}

/**
 * Sign-off's report (planning/pipeline-build.md, chunk 8, decided 2026-12-10): generated by code
 * for any work a pipeline does, never written by an agent. What Sign off does, the tree, what each
 * pipe did, the changes against `complete`, and the checks.
 */
export type SignOffReport = {
  /** Where Sign-off is: preparing (merging and running its rules), fixing (a fix concern is out), ready for your Sign off, or waiting on you after an escalation. */
  status: 'preparing' | 'fixing' | 'ready' | 'escalated' | 'failed'
  /** Why Sign off can't be pressed, in one line; `null` when it can. */
  blocked: string | null
  summary: string
  /** The tips it prepared from. */
  prepared: { complete: string; endeavor: string; at: string } | null
  /** The pipes after the merge, in order, each with its steps (a mechanical pipe's rules) and what else on `complete` would go out with it. */
  after: { pipe: string; name: string; kind: 'agent' | 'mechanical'; starts: 'automatically' | 'manually'; steps: { rule: string; kind: 'run' | 'confirm'; text: string }[]; alsoShips: Carried[]; lastRun: string | null }[]
  /** The tree, flattened in order, each node with its depth under the root (0). */
  tree: { id: string; title: string; summary: string; depth: number }[]
  /** Every approval in the endeavor, by pipe in the pipeline's order: its manifest, and flags for a fix (names no node) and overrides. */
  pipes: { pipe: string; name: string; approvals: { commit: string; subject: string; summary: string; at: string; nodes: number; fix: boolean; overrides: string[] }[] }[]
  /** The endeavor's changes against `complete`: everything outside `b-aide/`, then the tree's own files. */
  changes: FileDiff[]
  designChanges: FileDiff[]
  /** What merging `complete` in brought: commits on `complete` the endeavor didn't have. */
  tangential: { commit: string; title: string }[]
  /** Preparation's own failures: a conflict merging `complete` in, or changes to rules, pipes or pipelines. */
  problems: string[]
  /** Sign-off's agent's verdict, when agentic rules are attached. */
  agentSummary?: string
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
  /** The root's endeavor worktree, for the terminal and file links. */
  worktree: { path: string; port: number } | null
  /**
   * The artifacts of consolidated units started on this node (`<id>.<pipe>.md`, decided
   * 2026-12-09: a unit belongs to its top node's card): from the unit's own worktree while a pipe
   * works there, else as landed. `pending` while it isn't on the endeavor branch yet.
   */
  artifacts: { pipe: string; pipeName: string; unit: string; text: string; pending: boolean }[]
  /** Root only, while Sign-off is preparing or waiting: its report. */
  signOff?: SignOffReport | null
  /** Pipes after the merge that you aborted: each can be started again or marked done. */
  markable?: { pipe: string; pipeName: string }[]
  /** Root only: signed off, so the endeavor branch is gone and pipes after the merge work from `complete`. */
  signedOff?: boolean
  /** A run on this node whose card is another node's: a consolidated unit started higher up. */
  elsewhere: { pipe: string; pipeName: string; unit: string; top: string; topTitle: string; label: string } | null
  /** Suggestions from runs on units whose top is this node, still open or with the legislator. */
  suggestions: RuleSuggestion[]
  /** Open rule changes started from this node's escalated run, by rule: Change rule opens them again. */
  ruleChanges: Record<string, string>
  /** The open plumber change started from this node's escalated run, if any: Change <pipe> pipe opens it again. */
  pipeChange: string | null
  /** Each pipe's colour and icon (chunk 11): the header and chips follow the pipe a node's step is on. */
  pipeLooks: PipeLooks
}

// ---- Rules (planning/pipeline-build.md, chunk 9) ----

/** Where rules are listed: a project's folder, or `user` for your own in `~/.b-aide/rules/`. */
export type RuleScope = string

/** A turn in a pipe change's conversation with the plumber (chunk 11). */
export type PlumberTurn =
  | { kind: 'started'; text: string }
  | { kind: 'you'; text: string; youEdited: PipeField[] }
  | { kind: 'plumber'; text: string; changed: PipeField[] }
  | { kind: 'note'; text: string }

/** A pipe in the Pipes tab's list: icon, colour, name and kind (decided 2026-12-10). */
export type PipeSummary = { id: string; name: string; kind: Pipe['kind']; color: string | null; icon: string | null; change: string | null }

export type PipeList = { project: string; label: string; pipes: PipeSummary[]; newChanges: { id: string; name: string }[]; problem?: string }

/** A rule a pipe's page can tick. */
export type TickableRule = { name: string; kind: RuleKind; description: string }

/** A pipe's page: the pipe in effect (`null` for a new one, or Sign-off with no file), the open change, and what the form offers. */
/** What deleting a pipe would do, or what refuses it: read when the Delete dialog opens, since it reads every root's snapshot. */
export type PipeDeletion = { unattached: string[]; mine: string[]; refusedBy: { pipelines: string[]; roots: { id: string; title: string }[] } }

export type PipePage = {
  project: string
  id: string | null
  inEffect: PipeDraft | null
  /** Its file exists on complete (Sign-off can run without one). */
  hasFile: boolean
  change: PipeChangeView | null
  projectRules: TickableRule[]
  yourRules: TickableRule[]
  /** Pipelines that list it, by name. */
  pipelines: string[]
  /** What Delete pipe would say, or why it's refused. */
  problems: { level: 'error' | 'warning'; message: string }[]
  /** Where it came from in your library, when it's a copy (chunk 12). */
  link: LibraryLink | null
  /** This page is your library's. */
  library: boolean
}

export type PipeChangeView = {
  id: string
  pipe: string | null
  draft: PipeDraft
  turns: PlumberTurn[]
  working: boolean
  failure?: RunFailure
  problems: { level: 'error' | 'warning'; message: string }[]
  from?: { kind: 'escalation' | 'suggestion'; project: string; node: string; label: string }
}

/** A pipe's colour and icon, for the node header and the tree map chip, by pipe ID. */
export type PipeLooks = Record<string, { color: string | null; icon: string | null }>

/** One line in a rule change's conversation with the legislator. */
export type LegislatorTurn =
  | { kind: 'started'; text: string }
  | { kind: 'you'; text: string; youEdited: RuleField[] }
  | { kind: 'legislator'; text: string; changed: RuleField[] }
  | { kind: 'note'; text: string }

/** A rule in the Rules tab: its kind, the pipes it's on (empty: unattached), and whether a change to it is open. */
export type RuleSummary = {
  name: string
  description: string
  kind: RuleKind
  pipes: { project?: string; pipe: string; pipeName: string }[]
  change: string | null
  problems: string[]
}

/** A new rule's change has no rule in effect yet. */
export type RuleList = { scope: RuleScope; label: string; rules: RuleSummary[]; newChanges: { id: string; name: string }[]; problem?: string }

/**
 * A rule's page: the version in effect, and the open change if there is one. The form shows the
 * change's `draft`, the files in the legislator's worktree; changes are marked against `inEffect`.
 */
export type RulePage = {
  scope: RuleScope
  inEffect: RuleDraft | null
  pipes: RuleSummary['pipes']
  change: RuleChangeView | null
}

export type RuleChangeView = {
  id: string
  /** The rule it changes, or `null` for a new rule. */
  rule: string | null
  draft: RuleDraft
  /** Save deletes the rule. */
  deleting: boolean
  turns: LegislatorTurn[]
  /** The legislator is mid-turn: the form and Save lock. */
  working: boolean
  failure?: RunFailure
  /** What `write_rule`'s checks say about the draft now: errors refuse Save. */
  problems: { level: 'error' | 'warning'; message: string }[]
  /** Pipes whose `rules:` Save rewrites (a rename or delete of a rule they list). */
  rewrites: string[]
  /** Where you came from: Save and Cancel go back there. */
  from?: { kind: 'escalation' | 'suggestion'; project: string; node: string; label: string }
}

// ---- Your library: copying both ways (planning/pipeline-build.md, chunk 12) ----

export type LibraryItemKind = 'pipeline' | 'pipe' | 'rule'
export type CopyDirection = 'to-library' | 'to-project'
/** For an ID the other side already uses: use its own (copy nothing), replace it, or copy in under a new ID. */
export type CopyChoice = 'keep' | 'replace' | 'rename'

/**
 * One thing a copy carries. `new`: the other side hasn't the ID; `same`: it has the same content;
 * `linked`: a different version of the same thing (its `copiedFrom` says so); `different`: another
 * thing with the same ID, which you must choose for.
 */
export type CopyRow = {
  key: string
  kind: LibraryItemKind
  id: string
  name: string
  state: 'new' | 'same' | 'linked' | 'different'
  primary: boolean
  choices: CopyChoice[]
  preset: CopyChoice | null
  /** What else on the other side uses it, which Replace changes (running endeavors included). */
  usedBy: string[]
  /** A free ID for Rename. */
  suggested: string
}

export type CopyDiff = { title: string; before: string; after: string }

export type CopyPlan = {
  direction: CopyDirection
  project: string
  projectLabel: string
  kind: 'pipeline' | 'pipe'
  id: string
  name: string
  rows: CopyRow[]
  /** The pressed item's file: both sides since the version it was copied at, or what the other side would get. */
  diffs: CopyDiff[]
}

export type CopyChoices = Record<string, { choice: CopyChoice; rename?: string }>
export type CopyResult = { id: string; libraryCommit: string | null; projectCommit: string | null }

/** A project's pipe or pipeline that came from your library, as its page shows it. */
export type LibraryLink = {
  library: string
  version: string
  /** Your library still has it. */
  exists: boolean
  /** Your library changed it since this copy was made. */
  newer: boolean
  /** The project's copy changed since it was made. */
  changedHere: boolean
}
