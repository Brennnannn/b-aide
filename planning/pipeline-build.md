# Building the pipeline

Build plan, 2026-12-07. How to replace B-aide's hard-coded chain with the pipeline designed in [conceptual/pipeline.md](conceptual/pipeline.md), in chunks that one build session each can do. That doc is the design; this one is the order, the scope of each chunk, and the formats the design left to engineering.

**Build the core app, not a use case** (decided 2026-12-08, your call). B-aide ships no default pipeline, pipes or rules: pipelines are yours, and you'll build your own (Dialogue, Scope, Build, feature and hotfix publishing, and so on) in the app once it's done. Until the Pipeline tab (chunk 10) exists, a chunk that needs a pipeline to test with hand-commits one to the scratch project; it isn't shipped. Pipe names in this plan (Dialogue, Scope, Build) are examples of what a user's pipeline might hold, not something B-aide provides.

## Where it starts

What runs for real today: project setup and inspection, folders and the sidebar, endeavors in git, worktrees, the terminal, the session machinery (`server/agents/launch.ts`, `sessions.ts`, `server/mcp/stdio.ts`), **Dialogue** (`server/agents/dialogue.ts`) and **Scoping** up to the commit on Build plan (`scoping.ts`, `endeavors/plan.ts`, `scope.ts`).

UI only, on sample data: build-plan run states, the review log and suggestions, the task's Dialogue, the legislator's rule page, the sign-off page, publish steps, notifications, usage evidence. No backend for build, checks, review, escalation, the legislator, sign-off or publish.

## Rules for every build session

1. **When something is unclear, or the plan doesn't make sense against the code or the design, ask; don't pick.** Stop and ask the user, saying what you found, the options you see, and which you'd recommend. This holds for product behaviour, UI, formats this plan doesn't fix, and any place where this plan and [pipeline.md](conceptual/pipeline.md) disagree. Pure implementation detail inside your chunk (a function's name, how a module splits) is yours.
2. **pipeline.md wins over agents.md, language.md and rules.md** where they conflict: those describe the old chain. Use them for what pipeline.md keeps (the file format of nodes, IDs, the command contract, coming back, failures). If you can't tell whether something old still holds, ask.
3. **Replace the old chain in place; don't keep both.** There is no migration translator ([parked](conceptual/pipeline.md#migrating-todays-chain)): old code goes when its replacement lands, and stays readable in git history, where the later migration session will read it. Endeavors made by the old chain don't need to keep running.
4. **Native HTML first** (`<dialog>`, `<details>`, native drag events) before hand-rolled state. Reuse `@ui` (`src/ui`) and the existing components.
5. **Stay inside your chunk.** If it needs something a later chunk owns, do the least that lets yours work and say so in your report, or ask.
6. **Verify:** `pnpm check-types` passes, and the chunk works in the app (`pnpm dev:web` in the browser pane, on a scratch project set up through Setup). There's no test runner in the repo; ask before adding one.
7. **Git:** work on a branch `pipeline/<nn>-<slug>` cut from the branch the prompt names. Commit, push the branch, and don't open a pull request. Report the branch name.
8. **UI needing review:** note it in [ui-todo.md](ui-todo.md) in that file's style ("Built <date>, needs your review"), and tell the user how to try it.
9. **Breaking is allowed:** a chunk may break something a later chunk fixes (see [While it's being built](conceptual/pipeline.md#the-pipeline-pipes-and-connectors)). Note what's broken in your report.
10. **Report at the end:** what was built, what you verified and how, what's left or deferred, and any decision the user made during the session. Write the user's decisions into pipeline.md or this plan, wherever they belong.

## Formats this plan fixes

The design left these to engineering. They're fixed here so every chunk agrees on them. Changing one means asking.

### Pipelines: `b-aide/pipelines/<id>.md`

An example (none ships):

```markdown
---
name: Default
default: true
pipes:
  - { pipe: dialogue, appliesTo: node,     starts: manually,      approves: you }
  - { pipe: scope,    appliesTo: sub-tree, starts: manually,      approves: you }
  - { pipe: build,    appliesTo: artifact, starts: automatically, approves: automatically }
  - { pipe: sign-off }
  - { pipe: publish,  appliesTo: artifact, starts: automatically, approves: automatically }
---
```

- A project can have several; exactly one has `default: true`.
- `appliesTo` is `node`, `artifact`, `sub-tree` or `root` (revised 2026-12-08; see [Which pipe can feed which](conceptual/pipeline.md#which-pipe-can-feed-which)).
- Sign-off appears exactly once and takes no settings: it's always root, starts automatically, approved by you.
- A pipe appears at most once per pipeline, because approvals name pipes by ID.
- A root's frontmatter says `pipeline: <id>`. The copy of this file on the root's endeavor branch is its snapshot, and it's never updated there.

### Pipes: `b-aide/pipes/<id>/pipe.md`

```markdown
---
name: Build
kind: agent            # or mechanical
tools: [Read, Grep, Glob, Edit, Write, Bash]
model: anthropic.subscription/opus
effort: medium
maxTurns: { base: 40, perNode: 20, cap: 150 }
rules: [ui, typecheck]
copiedFrom: { library: build, version: 3f2a91c }   # only on a copy from your library
---
The base prompt.
```

- A mechanical pipe has only `name`, `kind` and `rules`.
- Any pipe may add `color:` (a CSS colour) and an `icon.svg` beside its `pipe.md` (chunk 11, decided 2026-12-09).
- `sign-off/pipe.md` holds `rules`, `model`, `effort` and `maxTurns`; its prompt is B-aide's and any body is ignored.
- The ID is the folder name.
- **Read from `complete`'s tip**, never from the endeavor branch. Rules are read at each run of a mechanical rule, and at each fresh start for agentic rules and base prompts.

### Rules: `b-aide/rules/<name>/SKILL.md`

- **Flat, one folder per rule.** An agentic rule is a body. A mechanical rule has `steps:` (each `run:` or `confirm:`) and optionally `paths:`.
- `tools:` stays as in [rules.md](rules.md#tools).
- The kind is the shape of the file; no field stores it.
- Personal rules live in `~/.b-aide/rules/<name>/`. Personal attachments live in `~/.b-aide/attachments.json`, as `{ "<project key>": { "<pipe id>": ["my-style"] } }`.

### Approvals: commits with trailers

- **An approval is one commit** on the branch the pipe works on (the endeavor branch, or `complete` after Sign-off), landed by compare-and-swap. Its trailers:
  ```
  B-aide-Pipe: scope
  B-aide-Unit: checkout.4f1a2.b7d05@scope
  B-aide-Node: checkout.4f1a2.b7d05
  B-aide-Node: checkout.4f1a2.b7d05.1c2d3
  ```
  There's one `B-aide-Node:` per tree node the unit covers. A concern that brings its own input (a fix from Sign-off) has no `B-aide-Node:`.
- **An approval whose content is unchanged makes no commit**, so it makes nothing stale.
- **Current:** a node's approval by pipe P is current when it comes after (in the branch's history) that node's latest approval by every earlier pipe in the root's snapshot.

### Units, artifacts and conversations

- **Unit ID:** a tree node's ID. For a consolidation, it's `<top node id>@<pipe id>`, and an artifact pipe after it runs on that same unit.
- **A consolidation's artifact file** sits next to the top node's file, as `<top node id>.<pipe id>.md` (today's `<id>.build.md`, generalised). The first message gives the agent the path.
- **A run's conversation** is a file in the worktree, `<unit>.<pipe id>.dialogue.md`, handled as Dialogue's file is today: committed with the approval and then removed. Live run figures stay in program state.

### Agent tools (B-aide's MCP server)

| Tool | Who gets it | Does |
|---|---|---|
| `offer_approval({ summary })` | every agent pipe | Commits the worktree. Runs the pipe's mechanical rules, whose failures are the result in the same run. Then waits for your Accept, or lands, as Approves says |
| `throw_concern({ target: { pipe, nodes? } \| "self", reason })` | every agent pipe | Pauses this run, with its work kept. `"self"` asks you |
| `reply`, `breadcrumb` | every agent pipe | As today |
| `suggest_change({ kind: "rule" \| "pipe", name?, proposal })` | every agent pipe | Stored with the project and shown on the card for Accept or Dismiss (built in chunk 9) |
| `write_answer`, `create_child`, `update_child`, `delete_child` | node pipes | Build an Answer or Sections |
| `history` | node pipes | A node's earlier conversation with this pipe, as it stood when an approval closed it (kept from Dialogue, decided 2026-12-08, your call) |
| `write_pipe` | the plumber | Changes this pipe's fields and prompt, checked at once |

A run that ends without calling either verb is waiting on you: its reply is the question, as a Dialogue turn is today.

**Approves: you always waits for your Accept** (decided 2026-12-08, your call), conversational pipe or not: code can't tell one from another, since conversational is only how the prompt is worded. The agent offers once it reads your words as agreement, and you confirm with Accept, or Decline with your words. A pipe that should land on its own offer is set to approves: automatically.

**Your press restarts a pipe on a unit it has already approved** (decided 2026-12-08, your call): a manual Start, or writing on the node, works once the pipe's wait is met and nothing overlaps, even with an empty batch, and then runs on the whole unit. That's how a node's approved Answer is reopened. It's never asked for (no ring), and an automatic pipe never starts this way. `PipeStart.pressable` says so.

## No built-in default pipeline

Revised 2026-12-08, your call: B-aide ships none (see the top of this plan). Scaffolding writes no pipeline, pipes or rules. Sign-off is built in, so a pipeline names it without a `sign-off/pipe.md`; that file only holds Sign-off's rules and model settings when you add them. Today's `server/prompts/{dialogue,scoping,build}.md` stay readable in git history for when you write your own pipes' base prompts.

## The chunks

Run them in order unless "Can run beside" says otherwise. Each chunk lists the pipeline.md sections to read first; read the whole of pipeline.md's Terms and Consolidation as well.

### 1. Formats and loaders

**Read:** What a pipe holds, Where rules live, Publish kinds become pipelines, Three homes, The legislator and the plumber (point 4, the Save checks).

- Types in `shared/` for pipelines, pipes and rules, plus readers from `complete`'s tip (personal rules and attachments included).
- The Save checks as pure functions (revised 2026-12-08):
  - one Sign-off;
  - each pipe at most once;
  - the first pipe is a node pipe, and each pair of neighbours is allowed by [the table](conceptual/pipeline.md#which-pipe-can-feed-which);
  - plus pipe-level checks (an agent pipe has a base prompt, its tools exist, its model exists).
  - ~~every pipe reachable~~ dropped: a linear pipeline makes it always true.
- Rules flattened to the two kinds.
- ~~Scaffolding writes the built-in default pipeline into the `Instantiate B-aide` commit.~~ None ships (2026-12-08). Scaffolding stops writing the `feature` publish rule too, and New endeavor's publish picker breaks until chunk 8 replaces it with a pipeline picker.
- `shared/settings.ts`: `agents.<agent>` keeps only the legislator and the plumber, since pipes carry their own model, effort and turns.
- **Done when:** on a scratch project set up through Setup, with a test pipeline, pipes and rules hand-committed to `complete`, the API returns them parsed, with check results.

### 2. Approvals and node state from git

**Read:** Cardinality (all of it), Where a node is, The root's pill, No Offers field.

- Replace `server/endeavors/states.ts` and `NodeState`. Work out from the trailers each node's per-pipe state: approved and current, stale, not reached. Program state adds running, waiting on you, paused and failed.
- The sub-tree wait, the batch (missing or stale), context nodes, the overlap rule, and the root's pill rule.
- The API serves a strip per node and a pill per root. The UI can show it plainly for now; chunk 4 designs it.
- **Done when:** for hand-made commits with trailers in a scratch repo, the API reports the right strip, wait, batch and pill. Include stale after an Answer change, and a node already past the pipe treated as context.
- **Built 2026-12-08** (branch `pipeline/02-approvals`). The work is `pipelineState` in `shared/node-state.ts`, pure; `server/endeavors/states.ts` reads the approvals (`git log --topo-order` over the state branch), the root's snapshot (`b-aide/pipelines/<id>.md` on its endeavor branch, pipe names from `complete`) and the runs. The endeavor API serves `strip` per node, `pill` per root, and `starts` (each unit a pipe could start on, with its wait, batch, context and overlap). Program state for runs is `pipeRuns` in `state.json`, keyed by pipe and unit, for chunk 3's runner to write. Until then, today's Dialogue and scoping are read as the runs of pipes with IDs `dialogue` and `scope`, and their own code keeps the old states in `server/endeavors/legacy-states.ts`; both go with chunks 3 and 6. Readings taken from the design's examples, for chunk 4 to confirm with you: your Start for a sub-tree pipe is asked at the topmost node where it can start, not at every node inside it; a manual pipe's Start rings over a stale approval (the segment keeps a `stale` flag); the pill names a root-wide pipe by its name ("Scope: your Accept") and anything else by its node ("Disputes: your reply"). Confirmed in chunk 4 (2026-12-08), except the pill: it always names the node.

### 3. The agent-pipe runner, with Dialogue ported

**Read:** What a pipe holds (shared block, tools, first message), Conversational is wording, Integration is part of every approval, The three settings, Dialogue isn't fixed.

- **Generalise `sessions.ts` and `launch.ts`** to run any agent pipe:
  - system text = shared block, then the base prompt, then agentic rules (project and yours);
  - tools by position;
  - the first-message template;
  - turns from the pipe;
  - warm and resume kept as today.
- Runs are keyed by pipe and unit.
- `offer_approval` with Approves you or automatically. Accept and decline (decline sends your words to the agent). Starts manually with an optional message. Starts automatically once the wait is met. A compare-and-swap landing on every approval.
- Port Dialogue onto it as the first pipe of a test pipeline on the scratch project: `finalize_answer` and `finalize_sections` go, `write_answer` with `offer_approval` replace them. Delete the Dialogue-only code paths.
- **Done when:** on the scratch project, a root's Dialogue runs from your first message to an approved Answer and to a Split whose children start at the first pipe, all through the generic runner, and the node shows Dialogue approved.
- **Built 2026-12-08** (branch `pipeline/03-runner`). The runner is `server/pipeline/runner.ts`; its tools are `tools.ts`, and the approval commits and their compare-and-swap landing are `approvals.ts`. `sessions.ts` takes a job's system parts and a pipe context; a pipe's run is agent `pipe`, keyed `runKey(pipe, unit)` in `runs`, `pipeRuns` and its session. System text: `server/prompts/pipe.md` (the shared block), `pipe.node.md` for a node pipe, the base prompt, then agentic rules. First message: `pipe.first-message.md`. On an offer, the approval as it would land is kept under `refs/b-aide/offers/<pipe>/<unit>` for chunk 4's approval view; Accept builds it again on the tip as it is then. An approval of an unchanged artifact whose nodes are already current makes no approval commit (only the conversation is committed and closed). Pipes that start automatically are started after every landing. Dialogue, `finalize_answer`, `finalize_sections`, Finalize and the old `<node>.dialogue.md` conversations are gone. Today's `server/prompts/dialogue*.md` are in git history. Left for later chunks: runs only on node units (node pipes, and artifact pipes after them; consolidations are chunk 6). `throw_concern` at an earlier pipe opens that pipe's conversation on the nodes and pauses the thrower, but nothing resumes it except your reply (chunk 7). No `suggest_change` yet (chunks 9 and 11). No mechanical rules at the exit (chunk 5). Nothing starts automatically on app start, only after a landing. Scoping still reads conversations under the old names, and shows only where the pipeline has a `scope` pipe (chunk 6).

### 4. The node strip, the pill and the approval view

**Read:** Where a node is (all), Showing a concern, The sign-off page becomes sign-off's artifact (for the approval view).

- The strip on the node card, with all seven segment states and the one-line label. The root's pill. Buttons in generic words: Start <pipe>, Accept <pipe>.
- One approval view for every pipe approved by you: the manifest, the commit's diff, a diff against the previously accepted artifact, Accept and Decline.
- Wire notifications to "waiting on you", and remove the notification samples.
- **Done when:** the strip, pill and approval view show chunk 3's real runs. Then **ask the user to review the strip cold**, before anything else is built on it. If it isn't intuitive, the design gets reworked rather than explained.
- **Built 2026-12-08, reviewed 2026-12-09** (branch `pipeline/04-strip`). Your review made it minimal: no tiles, no pill on screen, no sidebar dot. A card says its step and next action ("Check | Reply"), its hover lists every step ("Dialogue | Complete"), and four colours carry the state: red when the action is yours (Reply, Accept, Start, Retry), yellow while it goes on without you (Running, Paused, Stale), green Complete, grey Unreached; the step text, the card's outline and the tree map's chip all use them (`src/components/endeavor/pipeline-strip.tsx`). The pill is still worked out server-side, for notifications. The hero animation works again (the work pane is keyed by root and draws the next node's card while it loads). The approval view is `src/components/endeavor/approval-view.tsx`, served by `GET /api/endeavor/approval` (`server/pipeline/approval-view.ts`). Notifications come from each root's pill (`src/lib/waiting-notifications.tsx`). Still to review with you: the action row, the approval view and the notifications (ui-todo.md). Left for later: "Holding up <pipe>" is chunk 7; a root keeps every node in one file, so both of the approval view's diffs show that whole file; pipe icons and colours are chunk 11. Seen in passing: a pipe with an unknown `kind:` still started (chunk 1's reader); fixed in chunk 5, where a pipe whose file has errors doesn't start.

### 5. Mechanical rules and mechanical pipes

**Read:** How rules apply, Where rules live (`paths:`, a failing step), Sign-off and publish (`confirm`), Left before it's fully designed C (escalation).

- A runner for mechanical rules at an agent pipe's exit, under the [command contract](rules.md#command-contract) with its variables recast for units. `paths:` filters which rules run. Failures go back as `offer_approval`'s result.
- Mechanical pipes: attached rules in name order; `confirm` gives Continue or Abort; a failed step gives Retry step, Skip step or Abort.
- ~~The exit checks B-aide ships for Answer and Sections.~~ Revised 2026-12-09, your call: there's nothing left for shipped rules to check, since `offer_approval` takes no content and the tree tools already refuse a node with both. `offer_approval` on a node pipe refuses what the tools can't stop (no Answer and no Sections, a `depends_on` left dangling, a node file that doesn't parse or holds both) as a plain error in code: no rule, never counted toward escalation.
- Escalation counted per rule, per pipe, per unit (concern counting comes in chunk 7). At `escalateAfter`, the run asks you. Override as today.
- Reuse `procedure.tsx` and `run-states.tsx` where they fit.
- **Done when:** a failing mechanical rule on Dialogue's exit goes back to the agent and escalates on the third failure, and a mechanical test pipe runs, pauses and retries.
- **Built 2026-12-09** (branch `pipeline/05-mechanical`). Mechanical rules run in `server/pipeline/mechanical.ts` (`sh -c` in the endeavor worktree, their steps' state on the run's record in `pipeRuns`, output under `~/.b-aide/projects/<key>/outputs/`); an agent pipe's exit is `server/pipeline/exit.ts`, which `offer_approval` calls; mechanical pipes, Continue, Abort, Retry step, Skip step and Override are in `runner.ts`. The command contract's variables, recast for units: `B_AIDE_BASE` is the commit before the previous pipe's approval for an artifact pipe, else the endeavor branch's tip when the run began; `B_AIDE_CHANGED_FILES` is everything the worktree changes from it, untracked files included; `B_AIDE_NODES` is the unit's nodes, one per line; plus `B_AIDE_UNIT`, `B_AIDE_PIPE` and the worktree's `PORT`. At an agent pipe's exit every rule runs (a failed step ends only its own rule), so the agent gets every failure at once; on a mechanical pipe the first failed step stops it for you. Escalation counts per rule on the run's record, which goes when the pipe's approval of the unit lands, so the count runs until then; at `escalateAfter` and on every later failure, B-aide writes a turn with the failures and the agent is told to ask you. An override makes the rule count as passed until the approval lands, which records `B-aide-Override: <rule> (<reason>)`. An aborted mechanical run is kept as `aborted`: its segment asks for your Start, and it never restarts by itself. A pipe whose `pipe.md` has errors doesn't start; a run already going can still be answered. Your calls this session (2026-12-09): the Answer and Sections checks above; the card's words (a confirm step is "<pipe> | Continue", a failed step "<pipe> | Retry", aborted "<pipe> | Start"); escalation is the agent writing to you, with Override from the card; a pipe with errors refuses to start; a `confirm` step pauses for you at an agent pipe's exit too. Left for later: an approval commits only the node files under the root's folder (`runFiles`), so what a rule's steps change elsewhere in the worktree isn't committed yet (Build's worktree, chunk 6); `B_AIDE_CHANGED_FILES` includes other runs' uncommitted conversation files, since a root's runs share one worktree; concern counting is chunk 7; Change rule and Pipe wrong from an escalation are chunks 9 and 11.

### 6. Consolidation: Scope and Build as pipes

**Read:** Sub-tree defined, One session per batch, Units only grow coarser, Your pipeline in the settings, Work on a consolidated unit, The first message is B-aide's.

- Sub-tree and root units, and the consolidated unit. An artifact pipe runs on the previous pipe's artifact.
- Port Scope: Plan build becomes Start Scope, Build plan becomes Accept Scope, and feedback is a decline. `plan.ts`'s task table and validation go: the plan is now one Build session's brief.
- Build as an agent pipe in its own worktree on the plan's unit, starting automatically and approving once its rules pass.
- The plan's page holds the runs acting on it. Retire the per-task build-plan UI.
- **Done when:** a fully designed sub-tree goes Start Scope, Accept Scope, then Build runs and lands, and every covered node shows Build approved.
- **Decided before building (2026-12-09, your calls):**
  - **A worktree per consolidated unit.** The first run on a `<top>@<pipe>` unit forks a worktree for it, on a short-lived branch; every later pipe on that unit (Scope, then Build, then a Review) works there in turn. Node-unit runs keep sharing the root's worktree. Its approvals commit **everything that worktree changes**, code and what rule steps change included, since nothing else runs there. Conversations stay in the root's worktree, where the card reads them. The unit's worktree goes once no pipe after the last approval works on that unit. Nodes aren't branches: everything still lands as commits on the one endeavor branch.
  - **Landing: merge the tip in, then squash.** At the offer, B-aide merges the endeavor tip into the unit's worktree (a conflict stops there, with the markers left and the files named in the result, not counted toward escalation), runs the exit rules, then lands one approval commit by compare-and-swap. If the tip moved meanwhile, or before your Accept, it merges and runs the rules again.
  - **B-aide fixes no artifact format.** Scope's agent writes `<top>.scope.md` with the Write tool, as its prompt says; a mechanical rule at Scope's exit checks the format, as for any formatted text artifact. `plan.ts`, its validation and the Versions block go.
  - **`B_AIDE_ARTIFACT`, one variable for every rule:** the file holding the unit's work, from the unit ID: a node's file for a node unit, `<top>.<pipe>.md` for a consolidated one.
  - **A consolidated pipe's tools:** `breadcrumb`, `reply`, `offer_approval`, `throw_concern` (self, or a node pipe on any node of the root) and `history`; no tree tools.
  - **No new page.** A consolidated unit belongs to its top node: that node's card shows its runs (conversation, approval view, steps) and its artifact file rendered, as it shows any run. Every covered node shows its own step, linking to the top node's card. The build-plan task table goes.
- **Built 2026-12-09** (branch `pipeline/06-consolidation`). Sub-tree and root pipes run through `runner.ts` on `<top>@<pipe>`, covering the start's batch (context nodes are marked as such in the first message, which gives the unit as one tree with Answers in full: `unitTreeText` in `tools.ts`); an artifact pipe after one runs on the same unit and gets the consolidation's file in full. The unit's worktree is `server/pipeline/unit-worktree.ts`: forked from the endeavor tip as `b-aide/<top>@<pipe>` at the unit's first run, in `~/.b-aide/wt/<project>/<unit>`; at every offer B-aide commits it, merges the endeavor tip in, then runs the rules (`offerThrough` in `exit.ts`); the approval's tree is the worktree's (binary-safe, through git), on the tip by compare-and-swap; a tip that moved before landing, or before your Accept, sends it round again (`TipMovedError`). After a landing the unit's worktree resets to the new tip, the root's worktree checks out the files the approval changed, and the unit's worktree and branch go once the next pipe isn't an artifact pipe. `B_AIDE_ARTIFACT` is set for every rule. The shared block gains `pipe.unit.md` for runs on a consolidated unit, and the first message's part 1b gives a sub-tree or root pipe its artifact's path. Gone: `server/agents/scoping.ts`, `legacy-tools.ts`, `endeavors/plan.ts`, `scope.ts`, `legacy-states.ts`, the scoping and build prompts, `plans` and `tasks` in `state.json`, the plan-build and build-plan routes, `build-plan.tsx` and `review-log.tsx`. Verified on the scratch project from real runs: Start Scope on notes-app, a Decline that revised the plan, Accept Scope (one approval naming all four nodes), then Build started by itself, passed its exit rule and landed `notes.py` as one squashed commit; every node shows "Build | Complete". Found and fixed on the way: `rootOf` didn't know `@`; `writeTree` would have deleted an artifact file (node files are now told apart by their last segment, 5 hex characters, so a pipe whose ID is 5 hex characters would be misread); automatic starts now include sub-tree and root pipes, but not Sign-off until chunk 8. Left for later: a concern can target only a node pipe, and nothing resumes the thrower (chunk 7); a redo of a consolidation after a stale Answer starts from its last approval without the Answers' diffs in its first message (chunk 7's patch); a merge conflict at the offer is handed to the agent but hasn't been seen live; per-run logs and suggestions on the card come with chunks 9 and 11; `server/prompts/tools.md` still documents the old scoping and build tools (chunk 13); the command contract in rules.md doesn't list `B_AIDE_ARTIFACT` yet (chunk 13).

### 7. Concerns, redo and resume

**Read:** Resuming after a concern (all), `ask_user` is a concern at the thrower's own run, Showing a concern, Left before it's fully designed A and C.

- `throw_concern` at an earlier pipe and nodes, or at self. The thrower pauses with its worktree kept. Once the target approves again, every pipe in between redoes as a patch and starts automatically: unchanged needs no Accept, a changed artifact waits for Accept with its diff. The thrower then resumes with the diffs.
- A concern that brings its own input. Decline on an agentless pipe is a concern whose target you pick. Concern counts toward escalation. The "Holding up <pipe>" mark and the paused label.
- **Done when:** the doc's Refunds walkthroughs work end to end on the scratch project: an Answer change mid-Build, and a Split mid-Build.
- **Decided before building (2026-12-10, your calls):**
  - **A redo on a unit whose worktree a paused thrower holds gets a worktree of its own.** Scope and Build share the unit `<top>@scope`; while Build is paused its worktree stays untouched, and Scope's redo works in a short-lived worktree forked from the endeavor tip, removed once Scope lands.
  - **An unchanged redo needs no Accept**: if the redo's work equals the tip's, it lands at once as an approval commit with no file changes, naming its batch, so those nodes are current again. No special rule for current.
  - **A paused thrower doesn't hold its nodes against the pipes from its target down to the one before it** (its whole batch, not only the concern's nodes). A start of one of those pipes there is a redo: it starts by itself and never asks for your Start. The thrower still holds against itself and every later pipe.
  - **The thrower resumes** once the concern is settled (no run or open conversation of the target on its nodes), its wait is met again, and nothing in between is going. Its batch grows to the unit's nodes as they are now; the endeavor tip merges into its worktree at once (a conflict goes into its message); its message has the target's closed conversation, each changed node's diff and the artifacts' diffs. If the target approved unchanged, it resumes at once with the target's words.
  - **A concern runs its target's agent at once**, with the reason as its message (Dialogue's agent answers it and asks you; Build fixes); a mechanical target runs its steps again.
  - **A concern can target any earlier pipe**: node pipes on nodes, a consolidation or artifact pipe on the unit holding the named nodes, or the thrower's own unit with no nodes. With no nodes, the concern brings its own input: the target runs on the thrower's unit and its approval names no node.
  - **Decline on an agentless pipe** opens a `<dialog>`: the earlier pipe to send it back to, optional nodes, and your words; the declined pipe pauses as the thrower. Built now, fully tested with Sign-off in chunk 8.
  - **Concerns count toward escalation** per thrower, target pipe and unit, on the thrower's record until its approval lands. At `escalateAfter`, the target doesn't run: B-aide writes a turn in its conversation and it waits for your reply. No other button.
  - **On the card:** a body line, "Build paused on [Refund emails]" on the thrower's nodes, and "Holding up Build: [Notes app]" on the target node.
  - **The test runs for real:** reopen a Dialogue to agree an Answer that can't be built, Start Scope, and let Build throw.
- **Built 2026-12-10** (branch `pipeline/07-concerns`). A thrown concern is recorded on the thrower's run (`concern` in `pipeRuns`: target pipe, the units it runs on, nodes, reason, and the endeavor tip when thrown); `throw_concern` (`server/pipeline/tools.ts`) targets any earlier pipe, finding a consolidation's unit from the named nodes' latest approval by it (`concernUnits` in `server/pipeline/concerns.ts`), and with no nodes it's its own input: the target runs on the thrower's unit, flagged `input`, and its approval names no node. Once the thrower is paused, `deliverConcern` (`runner.ts`) starts the target's agent with the reason (first message part 9), or the target's steps for a mechanical one; at `escalateAfter` concerns from the same run at the same pipe, B-aide writes a turn there instead and it waits on you. `pipelineState` adds the overlap exemption, `PipeStart.redo` (started by `autoStart` whatever Starts says, never ringing), `resumes` (a paused thrower whose concern is settled, whose wait is met again, with nothing between going) and `NodeStrip.holding`. A redo on a unit whose worktree a paused thrower holds gets `<unit>+<pipe>` (`space` on its record), removed when it lands; its message (part 7) has its earlier artifact and each changed node's diff since its last approval, and `passOffer` lands an unchanged redo without your Accept (`changesNothing` in `approvals.ts`). `resumeRun` grows the thrower's batch, merges the tip into its worktree at once, and sends part 8: the target's conversation as its approval closed it, each node's diff and the artifact's diff since the concern, new nodes. Decline on an agentless pipe is `POST /api/endeavor/send-back` (`declineAsConcern`). Verified on the scratch project from real runs: Scope threw at Dialogue on Export (kept unchanged: Scope resumed with your words); Build threw at Dialogue on Storage, its Answer changed, Scope redid in its own worktree and waited for Accept with the plan's diff, Build resumed with the diffs and landed on all four nodes; Build threw at Export, Export was split into JSON export and Export count, both designed, Scope redid on the three, Build resumed with its batch grown and landed on six nodes; Ship (mechanical, approved by you, hand-added to the snapshot) declined back to Build with a fix, which landed naming no node, and Ship resumed and landed. Found and fixed on the way: a Start (and a concern's new target run) resumed a warm session from an earlier run, whose context was stale (now always fresh); a mechanical pipe on a consolidated unit never took the endeavor tip in (now at every start); a run naming no node showed on no card (now on its unit's top node). Left for later: concern counting was built but not seen reach the threshold live; Sign-off's fix concerns and their shared per-rule count are chunk 8; a mechanical pipe's own-input target keeps no `input` flag (it restarts its record); the node diffs compare each node's rendered text, so an unrelated reformat of a node shows as a change.

### 8. Sign-off, after the merge, and pipelines per root

**Read:** Finalization, Sign-off's rules, Sign-off and publish, Publish kinds become pipelines, Left before it's fully designed B.

- Built-in Sign-off: merge `complete` in, run its mechanical rules in a clean worktree, run its agent only if agentic rules are attached, generate the report (reuse `sign-off.tsx`'s sections), and on Accept, the `--no-ff` compare-and-swap merge.
- Pipes after the merge run from `complete`. Their concerns can only ask you.
- Publish as a mechanical pipe. Carried items, Publish again, Mark shipped.
- A pipeline picked per root replaces "Publishes as" on a new root. Rules and pipe insides are read from `complete`'s tip, so the cherry-pick broadcast never gets built.
- **Done when:** a root goes from Dialogue to shipped on the scratch project, through a failing Sign-off rule that sends a fix to Build.
- **Decided before building (2026-12-10, your calls):**
  - **Sign-off works on `<root>@sign-off`, in a fresh worktree each time it prepares**, forked from the endeavor tip with `complete` merged in. It prepares again when B-aide moves `complete` (another sign-off, a pipe after the merge landing), and at your Accept if `complete` or the endeavor tip moved since, which then waits for your Accept again. The sign-off commit is the prepared worktree's tree with `complete` and the endeavor tip as parents, moved onto `complete` by compare-and-swap.
  - **"Checks the rules match" becomes a guard:** an endeavor whose own diff touches `b-aide/rules/`, `b-aide/pipes/` or `b-aide/pipelines/` fails preparation like a rule, since rules reach `complete` only through the legislator.
  - **A fix goes to the pipe right before Sign-off, and each pipe judges a concern it receives:** an agent pipe fixes it or throws it on to the earlier pipe that should (the shared prompt says so); a mechanical pipe can't judge and passes an own-input concern straight on. On the way back every pipe it passed through resumes in turn (Ship runs its steps again on the fix), then Sign-off prepares again. A fix from Sign-off works with `complete` merged in, and its approval lands on the endeavor branch with `complete` as a parent.
  - **Escalation:** Sign-off's fix concerns count per rule on its record, which lives until the merge, so across the endeavor; conflicts merging `complete` in aren't counted. At `escalateAfter` no fix is thrown: Sign-off waits on you, with Override (recorded as `B-aide-Override:` on the sign-off commit) and Decline (the send-back dialog).
  - **The report is generic, for any work a pipeline does**, not the old chain's sign-off page: what Sign off does (the merge, then the pipes after it, and what else on `complete` would go out with them), the tree, what each pipe did (every approval in the endeavor with its manifest; overrides and fixes flagged), the changes against `complete` (`b-aide/` apart), and the checks with what merging `complete` in brought. No agent writes it; when Sign-off has an agent, its offer's summary shows too.
  - **After the merge:** the endeavor branch, the root's worktree and every unit worktree go. A signed-off root's snapshot is read from the sign-off commit's second parent. Pipes after the merge run in a worktree detached at `complete`'s tip and land their approvals on `complete` by compare-and-swap; a step that moved HEAD comes back as a merge, refused if it touches `b-aide/rules/`, `pipes/` or `pipelines/`.
  - **Nothing is carried automatically.** Any pipe may follow the merge, agent or mechanical; each root's are its own. The report lists what else on `complete` would go out with them, and an aborted one waits for your Start (Publish again) or **Mark <pipe> done** (asks first; lands its approval with `B-aide-Marked:`, no steps run), offered only on an aborted pipe after the merge.
  - **The picker:** New endeavor picks a pipeline (default preselected; one with Save-check errors can't be picked); the root's frontmatter gets `pipeline:`. A project with no pipeline can't create a root until the Pipeline tab (chunk 10).
  - **The test:** a fresh one-node root made in the UI on the scratch project, a Sign-off rule `changelog` that fails until `CHANGELOG.md` names the root, Ship between Build and Sign-off passing the fix on, and a mechanical `publish` after Sign-off pushing to a local bare `origin`.
- **Built 2026-12-10** (branch `pipeline/08-sign-off`). Sign-off is `server/pipeline/sign-off.ts`: `prepareSignOff` forks `<root>@sign-off`'s worktree fresh from the endeavor tip, merges `complete` in (`--no-ff`), applies the guard, runs Sign-off's mechanical rules with `at: 'sign-off'` (every rule runs, as at an exit), then launches its agent (`server/prompts/sign-off.md`: it doesn't edit; it offers or throws) only when agentic rules are attached, else waits for your Sign off. A failure throws a fix, an own-input concern, at the pipe before Sign-off (`throwFix`); `deliverConcern` in `runner.ts` passes it straight on through a mechanical pipe (`passOn`, which pauses it as the thrower), and an agent target with `fromSignOff` merges `complete` into its worktree first (`takeComplete`; its approval keeps that commit as `extraParent`). The shared prompt (`pipe.md`, and first-message part 9) tells a pipe to judge a concern and throw it on when it isn't its own. `acceptSignOff` checks both prepared tips (else prepares again), builds the commit (`B-aide-Endeavor:` trailer, overrides as `B-aide-Override:`) and moves `complete` with `advance` (fast-forwarding a checked-out `complete`), then removes the endeavor branch, worktrees and run records. An `onLanded` hook prepares a waiting Sign-off again when `complete` moves. After the merge, `snapshotRev` reads the snapshot from the sign-off commit's `^2`, unit worktrees fork detached at `complete`, approvals land on `complete` (a foreign HEAD becomes a second parent; the guard applies), and `markDone` lands `B-aide-Marked:`. The report is `signOffReport`, served as `EndeavorView.signOff`; what follows the merge is cached per `complete` tip, since reading it on every view took seconds. Automatic pipes also start once per project when B-aide first lists its endeavors, so a waiting Sign-off starts after a restart. Verified on the scratch project from real runs, on notes-app (already through Dialogue, Scope, Build and Ship, with Publish hand-added to its snapshot): Sign-off started by itself and failed `changelog`; the fix went to Ship, which passed it to Build; Build's agent judged it its own, added `CHANGELOG.md` and landed with `complete` as a parent; Ship resumed (Continue, Retry step, Skip step, Accept); Sign-off prepared again, passed, and on **Sign off** merged into `main` (two parents, `main` fast-forwarded where it was checked out); Publish started by itself, pushed to the bare `origin` on Continue and landed on `main`; the root reads Shipped and nothing of it is left in `state.json` or the worktrees. The picker made a fresh root with `pipeline: test`. Not seen live: a fresh root taken the whole way (the plan's test), Mark done, Override at the escalation threshold, a guarded or conflicting merge, Sign-off's agent, and a fix thrown on by an agent pipe. What broke: a project with no pipeline can't create a root until chunk 10; the old `SignOffBody` sample sections (tasks, publish procedure) are gone. Left for later: after the merge the card doesn't show the consolidations' artifacts; "also goes out with it" can list a long history the first time a pipe runs on a project.

### 9. The legislator, for real

**Read:** Where rules live, A pipe's rules when it's renamed or deleted, The routes in (for `suggest_change`).

- **Can run beside** chunks 2 to 8, once chunk 1 has merged. It touches the rules pages and the legislator agent only.
- The legislator as a real agent: `write_rule`, ~~`try_rule`~~ (dropped 2026-12-10, see below), Save as a commit on `complete`.
- The rule page loses its samples and splits by kind (agentic or mechanical).
- The Rules tab lists every rule with the pipes it's on, and Unattached last. The routes in: your message, Change rule from an escalation, an accepted `suggest_change(kind: rule)`.
- **Done when:** creating, trying and saving both kinds works, and a saved rule is used by the next run without any propagation.
- **Decided before building (2026-12-10, your calls;** written into [pipeline.md](conceptual/pipeline.md#how-the-legislator-changes-a-rule)**):**
  - **Branch:** `edit-design` fast-forwarded to chunk 8 and pushed; 9 cut from it.
  - **Where the legislator works:** a worktree per open change, detached at `complete`'s tip (`~/.b-aide/wt/<project>/rule-<id>`); the draft is the uncommitted files under `b-aide/rules/<name>/`. It takes `complete` in before every turn and at Save; if the rule's folder moved on `complete` since the draft's base, Save is refused, the draft kept, and the legislator told to redo its change.
  - **Save:** one commit per change on `complete` (`commitTree` from the tip at Save time plus the draft, moved by `advance()`), subject `Rule: add|change|delete|rename … <name>`, body the legislator's last reply, trailers `B-aide-Rule:`, `B-aide-Prompted-By:` (escalation or suggestion), the legislator's model as co-author, B-aide's line; authored by you. Refused, naming them, if the project folder has uncommitted changes to the same files.
  - **No `try_rule`:** a mechanical rule may act outside B-aide (publishing). `write_rule` checks statically: `sh -n` syntax, `$B_AIDE_…` variables, commands present on this machine (a warning). "Trying" a rule means the next real run of a pipe that lists it.
  - **Attaching stays on the pipe's page** (chunk 11): the rule page only shows which pipes list a rule, and the Rules tab shows Unattached. For the test, rule names were hand-committed into the scratch pipes' `rules:`.
  - **Rules tab:** a page per project plus **User**, the same scope model; `/rules/project/<name>` and `/rules/user`. Your rules are written straight to `~/.b-aide/rules/` until chunk 12.
  - **Rename and delete:** Save rewrites the `rules:` lists of the pipes that name the rule, in the same commit (`attachments.json` for your rules). Rules stay on `complete`, not on the endeavor branch (asked and kept).
  - **Conversations:** one per open change; a second request on the same rule joins it. In program state (`ruleChanges`), gone on Save or Cancel.
  - **Routes in:** **Change rule** next to Override on an escalated card opens the rule page with the case, the run waiting; Save writes a turn with the commit and diff into the run's conversation, resets that rule's count and resumes the agent (Sign-off prepares again); Cancel writes a line and it stays escalated. `suggest_change` for every agent pipe, stored and shown on the card with Accept and Dismiss; `kind: pipe` shown with Accept disabled until chunk 11.
  - **Runs in flight:** a midway exit finishes with the old steps; the next offer uses the saved rule; an agentic rule is read at each fresh start; nothing restarts except the escalated run.
  - **Prompts:** `legislator.md` and its first message rewritten for the two kinds. Kept: use what the project has, the command contract, one actionable line per failure, short guidance, the case is evidence, ask only what blocks, the last reply is the commit body, a check is never loosened by the session it checks. Dropped: the five types, submissions, the copy of signed-off code, "no renaming". Tools: Read, Grep, Glob, `write_rule`, `write_rule_file`, `delete_rule`, `reply`, `breadcrumb`.
- **Built 2026-12-10** (branch `pipeline/09-legislator`). The server is `server/rules/`: `store.ts` (scopes, reading rules from `complete`'s tip or `~/.b-aide/rules`, the list with pipes and Unattached, the draft in the change's worktree, `takeComplete`), `checks.ts` (the static checks), `legislator.ts` (the change records in `state.ruleChanges`, the session through `runAgent` keyed `rule:<id>` with `event: rules`, its tools, and the routes in `changeFromEscalation` / `acceptSuggestion`), `save.ts` (the commit, the `rules:` rewrites, `onRuleSaved` / `onRuleChangeCancelled` in `runner.ts`) and `api.ts`. The draft format is `shared/rule-draft.ts`. `suggest_change` is in `server/pipeline/tools.ts`, stored in `state.suggestions` and served as `EndeavorView.suggestions`. The UI: `rules-nav.tsx` / `rules-page.tsx` (per project and User), `rule-form-page.tsx` and `legislator-chat.tsx` on real data (kind toggle; agentic Instructions and Tools; mechanical Steps, Paths and Files; the pipes it's on, read-only; change marks; checks; Delete rule), and Change rule plus the suggestions box in `work-pane.tsx`. **Verified on the scratch project from real runs in the UI:** the legislator made `notes-help` (mechanical) and `next-question` (agentic); each Save made one `Rule: add …` commit on `main` with the trailers, and the worktree went; a hand edit on the page (Paths cleared) saved as `Rule: change notes-help` with no body or legislator co-author. With both hand-attached to Dialogue, a fresh root's Dialogue had `next-question` in its system text (its replies end "Next question: …") and ran `notes-help` at its exit, which failed (notes.py's `--help` exits 1); Dialogue used `suggest_change(kind: pipe)`, shown with Accept disabled, and Dismiss cleared it; after 4 failures it escalated; **Change notes-help** opened the rule page with the case and "Back to Dialogue on Count command"; the legislator dropped the exit-0 requirement; Save committed it with `B-aide-Prompted-By: dialogue on count-command`, wrote the commit and diff into the run's conversation, cleared the count, and the resumed run's next offer passed `notes-help`. Not seen live: Cancel from an escalation, Accept on a rule suggestion, a refused Save (rule moved on `complete`, or a dirty project folder), rename and delete with their `rules:` rewrites, User rules, and Change rule on Sign-off. A step longer than one line is saved as YAML `|` block text inside the list; not yet read back live. **What broke:** the old Rules tab (per-step tabs, Global scope, sample rules, scripted legislator) is gone, with its URLs; `task-dialogue.tsx` (the old sample Change rule) was already imported nowhere and is left as it was. **Left for later:** a reply typed on the card is lost when a suggestion's Dismiss re-renders it; the sidebar's endeavors list is slow to appear on a project's first load.

### 10. The Pipeline tab

**Read:** The plumber (Who edits what, The Pipeline tab), The legislator and the plumber (point 4).

- The row of pipes with Sign-off fixed in its place: drag to order, add a pipe (name, kind), delete one (with a warning naming the rules left unattached), the three dropdowns, Save (runs chunk 1's checks, then commits), several pipelines with a default.
- **What happens if:** a stubbed walk drawn as a table, with no model or command run.
- **Done when:** editing and saving the scratch project's pipeline commits it, a new root runs the new order, and a root already running keeps its snapshot.
- **Decided before building (2026-12-10, your calls):**
  - **Branch:** `edit-design` fast-forwarded to chunk 9 and pushed; 10 cut from it.
  - **Three top-level tabs, in this order: Rules, Pipes, Pipelines.** Pipes are their own kind of thing, with their own tab and page; a pipeline only references them. Nothing creates or deletes a pipe in the pipeline editor. The Pipes tab (list, New pipe, a pipe's page, Delete pipe) is chunk 11's, not this one; until then pipes are hand-committed, and this chunk's test adds the scratch project's existing, unused `check`.
  - **Routes:** `/pipelines` picks a project; `/pipelines/project/<name>` goes to its default pipeline; `/pipelines/project/<name>/<id>` is one pipeline's page, whose head lists the project's pipelines (the default marked).
  - **Default:** stays chunk 1's format (`default: true` in exactly one file). Make default rewrites both files in one commit. Rename changes only `name:`; the ID is fixed, since roots name pipelines by it. Deleting the default makes the first other pipeline in the page's list (by name) the default, in the same commit; you can reassign it after. A root naming a deleted pipeline is unaffected: its snapshot is on its endeavor branch (or the sign-off commit's second parent). A New endeavor draft naming it falls back to the default.
  - **Adding to the row** picks an existing pipe the pipeline doesn't list. **Taking a pipe off the row** removes the reference only, with no warning. The warning naming rules left unattached belongs to Delete pipe on the Pipes tab (chunk 11), which must also refuse while an unsigned root's snapshot lists the pipe, since a pipe's insides are read from `complete` and a root sitting at a deleted pipe can't run it.
  - **The three settings are on the pipeline's step**, as chunk 1's format has them, so one pipe can be set differently in two pipelines.
  - **Sign-off** drags like any pipe but has no delete and no dropdowns; dropping it first is caught by the first-pipe check. Its rules and model are its page's (chunk 11).
  - **Save:** one commit on `complete` (`commitTree` from the tip at Save time, moved by `advance()`), authored by you: the pipeline's file, plus the other file when the default moves. Subject `Pipeline: add|change|rename|delete <id>`; body generated, one line per change; trailers `B-aide-Pipeline: <id>` then B-aide's line; no agent co-author. Refused, with the draft kept on screen, if this pipeline's own file changed on `complete` since the page loaded; refused, naming them, if the project folder has uncommitted changes to the same files. The file is rewritten in the flow style of the format's example (comments in it are lost).
  - **The draft lives in the browser only.** The checks run live as you edit (`shared/pipeline.ts`), errors on the row of the pipe they name; the server runs them again at Save, and an error refuses it. Leaving with unsaved edits asks first.
  - **What happens if:** a practice run you read. Pick a case and code writes, step by step: the pipe and what it does, its unit and nodes, the approvals that stop counting, and where it waits for you (the press). No agent or command runs. It walks the draft, on a fixed stub tree drawn above the table (a root with two children, one split in two), by driving `pipelineState` (`shared/node-state.ts`) with made-up approvals and runs, so it decides as real endeavors do. Cases: every pipe approving in turn; each pipe throwing a concern at each earlier pipe, on one node; you sending back from Sign-off to each earlier pipe; each pipe failing.
  - **Pipelines are saved per project, but a pipeline joins a project when an endeavor is created:** New endeavor lists your pipelines, the project's first, then those only on your machine, and picking one of the latter copies it in. The machine list and that copy are chunk 12's (your library). So the Pipelines tab has **no New pipeline** button: it edits, renames, sets the default for and deletes the pipelines a project already has.
- **Built 2026-12-10** (branch `pipeline/10-pipeline-tab`). The server is `server/pipeline/edit.ts`: `pipelinesView` (`GET /api/pipelines`: the project's pipelines by name, each with its file's blob on `complete` as `base`, every pipe a row can reference, the problems), `savePipeline`, `makeDefault` and `deletePipeline` (`POST /api/pipelines/save|default|delete`). Each is one commit made like the legislator's Save: `commitTree` from the tip, `advance()`, one retry if `complete` moved, refused when the pipeline's own blob isn't `base` any more or the folder has the same files uncommitted. The file is written by `pipelineText`, in the format's flow style with its columns lined up. The UI is `src/pages/pipelines/` (`pipelines-nav.tsx`, `pipeline-page.tsx`), routed at `/pipelines`, with the nav item after Rules. The row uses native drag events; the checks run live from `shared/pipeline.ts`; `useBlocker` and `beforeunload` guard unsaved edits. What happens if is `shared/what-if.ts`: `whatIfCases` and `whatIf`, a walk that feeds `pipelineState` made-up approvals and runs on `STUB_TREE`, batching each pipe's same action across units into one row. New endeavor's draft falls back to the default when its pipeline has gone, and its "no pipeline" note links to the tab. **Verified on the scratch project in the UI:** a drag putting Scope first turned both errors red and kept Save off, and the same order posted straight to the API was refused (409, naming `scope`). Moving Ship ahead of Build, adding the unused `check`, setting Build to start manually and taking Publish off saved as `Pipeline: change test` on `main`, with one body line per change and `B-aide-Pipeline: test`. A fresh root, Order check, made from New endeavor, has the new order (Dialogue, Scope, Ship, Build, Check, Sign-off) and its Dialogue started; count-command still has the old order (Build automatic, Publish after Sign-off). With a hand-committed Hotfix pipeline: **Make default** rewrote both files in one commit; Save was refused with the folder's copy of `hotfix.md` uncommitted (naming it), and again after a hand commit changed it ("changed on main since you opened it"); **Delete pipeline** removed it and made Test the default again in one commit. What happens if drew "Every pipe approves" and "Check throws a concern at Dialogue on A" (Dialogue reopens A; Scope, Ship and Build on A stop counting, then redo by themselves; Check resumes). **Not seen live:** a real mouse drag. The browser pane's simulated mouse doesn't fire native drag events, so the drags were dispatched as `DragEvent`s on the cards, which run the same handlers; please try one by hand. Also not seen: the leave-with-unsaved-edits prompt, a rename-only Save's `rename` subject, and deleting a project's last pipeline. **What broke:** nothing known. **Left for later and simplifications:**
  - What happens if models your Decline of Sign-off as a concern on node A. The real one brings its own input and names no node, so the real walk resumes the pipes between rather than redoing them.
  - A failed run is retried at once.
  - Each concern is taken to change its target's work.
  - The scratch project's Order check root is left with Dialogue waiting for a reply.
  - The old `test` project in this home has no complete branch, so its endeavors list returns 500 and its Pipelines page says so; this was already the case before this chunk.

### 11. A pipe's page and the plumber

**Read:** The plumber (A pipe's page, Its tools, A pipe change reaches roots in flight, The routes in), Measuring a pipe.

- The pipe's form plus the plumber's chat, both editing, as on the rule page. `write_pipe`. Save commits.
- Attaching rules by ticks, in two lists: Project and Yours.
- Pipe wrong from an escalation, and an accepted `suggest_change(kind: pipe)`.
- Each run's log records the pipe version it ran with.
- **An icon and a colour per pipe** (decided 2026-12-09, your calls; see [What a pipe holds](conceptual/pipeline.md#every-pipe)). Colour: a plain colour picker, stored in `pipe.md` as `color:` and applied as a style. Icon: the picker searches lucide-static's `tags.json` and previews each icon from the CDN (`unpkg.com/lucide-static@<version>/icons/<name>.svg`, version pinned); the chosen SVG is saved as `b-aide/pipes/<id>/icon.svg` with the rest of the pipe. The node's header gradient and the tree map chip's icon then follow the pipe its current step is on, and the four status colours stay on the step text and the outline.
- Settings > Agents becomes one card per pipe, plus the legislator and the plumber, with evidence following the pipe ID.
- **Done when:** the plumber edits Build's prompt with you, Save commits it, and the next fresh Build start uses it.

### 12. Your library

**Read:** Pipes and pipelines are reusable: copy, not link; Three homes.

- `~/.b-aide/` as a git repo with an optional remote of yours.
- Save to my library and Update from library, each with a two-sided diff. `copiedFrom` and "your library has a newer …".
- Adding a library pipeline to a project, asking on ID clashes. A new project copies its pipeline from your library; there's no built-in default to fall back to.
- **Done when:** a pipe goes project to library to a second scratch project and back, with diffs.

### 13. Cleanup and docs

- Remove every remaining sample and dead path of the old chain.
- Carry the decisions into agents.md, language.md and rules.md, as pipeline.md's "Follow-ups outside this doc" lists.
- Close or rewrite the items in ui-todo.md that the pipeline changed.

### After the build

**Design your own pipeline with the user**, in a session of its own, from the hard-coded chain's git history ([parked](conceptual/pipeline.md#migrating-todays-chain)).

Still parked: running one pipe for real from the plumber.
