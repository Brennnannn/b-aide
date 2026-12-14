# The pipeline: pipes and connectors

Conceptual, started 2026-12-03. How B-aide's fixed chain of steps became one the user defines, and the machinery that takes: the design record, with its reasons. Built in chunks 1–13 of [the build plan](../pipeline-build.md) (2026-12-08 to 2026-12-14), whose Built notes say where the code differs. The design as it stands is in [agents.md](../agents.md), [language.md](../language.md) and [rules.md](../rules.md); where they differ, this doc wins.

**While it's being built** (decided 2026-12-08, your call): the build is deep development, and nothing depends on the app working in between. A chunk of [the build plan](../pipeline-build.md) may break something another chunk owns (creating a root, say) as long as a later chunk fixes it. Follow the plan rather than patching around the gap.

## Terms

- **Pipeline:** the whole sequence of work a project runs, from designing an endeavor to shipping it.
- **Pipe:** one piece of the pipeline: an agent (Dialogue, scoping, build, review, legislator), a step code runs (checks, sign-off preparation, publish), or a point where you decide.
- **Connector:** one way two pipes interact: what fires it, what it carries, and who decides it fires.
- **Agentic rule:** text a pipe's agent reads. **Mechanical rule:** steps code runs, each `run` or `confirm`. These are the only two words for rules, as the UI says (decided 2026-12-07): today's review commands and publish procedures are both mechanical rules. "Review command" and "procedure" below describe today's chain only.

## The requirement

**The current pipeline must be buildable in the system.** It's the pipeline B-aide's own developer uses; if the universal machinery can't express it, the machinery is wrong, not the pipeline. Every connector below is therefore a test case: the universal connector language has to be able to say it.

## Where we start: making the handoff universal

The order of pipes is the easy part. What's bespoke today is each **handoff**: every pipe ends through its own tool (`finalize_answer`, `submit_plan`, `submit`, `verdict`), and code does something specific with each one. So the first job is to inventory every connector, then find the few kinds they reduce to.

## The current pipes and their connectors

"Decided by" says who fires the connector: **code** (mechanically), **agent** (by calling a tool), or **you** (a control in the UI).

### Dialogue

Works an endeavor out with you, turn by turn, until it has a Solution: an Answer, or Sections (children). Read-only on code; it writes only through tools.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Start / resume | You → Dialogue | You write in a node's Dialogue | Your message; the breadcrumb and dialogue file on a cold start | You |
| Answer | Dialogue → the node | `finalize_answer`, once you've agreed | The Answer, written into the node's file; the node becomes **solved** | Agent |
| Split | Dialogue → child Dialogues | `create_child` + `finalize_sections` | New child nodes, each optionally with a seeded opening turn; the node becomes **sectioned** | Agent |
| Reopen another node | Dialogue → another node's Dialogue | `reopen` on another node | The reason, as that Dialogue's opening turn | Agent |
| Fully designed | Dialogue (every leaf in a subtree) → scoping | Every leaf solved, outside dependencies solved, nothing in flight, **and** you press **Plan build** | Not the discussion: code assembles the whole subtree as one tree (Answers in full, status, dependencies, files from earlier builds) | Code checks, you press |
| Stale | Dialogue → scoping (again) | You reopen a built node and its Answer changes | The node shows **stale**; Plan build revises with the Answer's diff | You (to reopen and to press) |

Note: Dialogue never hands anything to scoping directly. Scoping waits on a **condition across the whole tree** (fully designed), then a press. That's a join plus a gate, not a single handoff.

### Scoping

Turns a fully designed subtree into a build plan: groups nodes into tasks, orders them, and writes each task's brief.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Plan | Scoping → you | `submit_plan` passes code's validation (the session fixes errors in the same run) | `<id>.build.md`: Approach, a table of tasks, order, one entry per task | Agent |
| Feedback | You → scoping | You write feedback on a plan waiting for approval | Your words; the session revises and replies with `response` (a loop until you approve) | You |
| Build plan | Scoping → build (**fan-out**) | You press **Build plan** | One build session per task entry, started as order allows; each gets only its own entry and its nodes, pasted | You |
| Design gap | Scoping → Dialogue | `reopen` on a node outside the subtree with an undeclared dependency | The reason; the build doesn't start | Agent |
| Revise after cancel | Build → scoping | A `reopen` changed the structure of a task's nodes, so code cancelled the task | The earlier plan plus what's new (Answer diffs, changed code); the subtree goes back to Plan build | Code |

### Build

Builds one task in its own worktree; also runs as a **fix task** at sign-off, briefed by code instead of a plan entry.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Order | Build → build | A task waits for the tasks it comes after (`after`, `Depends on:`, overlapping `files`) | The earlier task's commit on the endeavor branch, as the later task's base | Code |
| Submit → checks | Build → checks (code) | `submit` | The worktree committed and applied onto the endeavor tip as one commit; the selected review commands run while the call waits | Agent |
| Checks fail | Checks → build (**loop**, same run) | A review command fails | Each failure's rule and trimmed output, as `submit`'s result | Code |
| Conflict | Checks → build (**loop**) | The task doesn't apply cleanly, at submit or when re-applied at merge | Conflict markers left in the worktree; the files and the task that changed them | Code |
| To review | Checks → review session | Checks pass and any agent review rule is selected | The task's commit and base, in the same worktree | Code |
| Integrate | Checks → endeavor branch | Checks pass and no agent review rule is selected | The task's commit; the endeavor branch advances (compare-and-swap) | Code |
| Answer wrong | Build → Dialogue | `reopen` on a node | The reason; the task pauses, with its work kept | Agent |
| Answers settled | Dialogue → build (**loop**) | Every node it reopened is solved again, and only Answers changed | Each changed Answer's diff and the files changed so far | Code |
| Stuck | Build → task's Dialogue (you) | `reopen` with the task's ID | The reason, as the opening turn | Agent |
| Escalate | Checks/review → task's Dialogue (you) | A rule reaches the escalation threshold (3 failures by default) | Code resumes the build session to write the opening turn; each attempt's output below it | Code |
| Merged | Build → (done) | Its commit is on the endeavor branch | The node is **built** (`B-aide-Node:` trailer); the task's Dialogue is committed and deleted | Code |

### Review session

Judges one task's change against its selected agent review rules, and only those. A fresh session each round.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Fail | Review → build (**loop**) | Any `verdict` fails (a missing verdict counts as failed) | Problems as `{file, line, what, fix}`; earlier rounds go to the next reviewer | Agent |
| Pass | Review → endeavor branch | Every selected rule passes | The task's commit; re-applied and re-checked if the tip moved | Code |
| Answer wrong | Review → Dialogue | `reopen` on a node | The reason; the task pauses, with its verdicts kept | Agent |
| Suggest a rule | Review → review log → legislator | `suggest_rule` on a verdict, then you press **Accept** (or **Dismiss**) | The proposal, with the commit and verdict attached | Agent proposes, you accept |

### Task's Dialogue (you and the build session)

Opens on an escalation. It isn't a pipe of its own, but a gate where you pick the route.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Guidance | You → build (**loop**) | You reply | Your words; it builds and submits again | You |
| One-time override | You → build | **One-time override**: you name a rule and a reason | The rule counts as passed at the next `submit`; `B-aide-Override:` trailer | You |
| Change rule | You → legislator | **Change rule** | Your words, plus the escalation's case | You |
| Design wrong | Build → Dialogue | `reopen` on a node from inside the task's Dialogue | As Answer wrong, above | Agent |

### Legislator

Writes and changes the project's rules with you. A side pipe: it's never part of an endeavor's main path, but it feeds back into every pipe.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Start | You / review / task's Dialogue → legislator | Your message on a rule's page, an accepted `suggest_rule`, or Change rule | The request plus its case | You |
| Save | Legislator → `complete` → every endeavor branch (**broadcast**) | You press **Save** (Accept) | One rule commit, cherry-picked onto every endeavor branch; tasks in flight check against it at their next submit or merge | You |
| Back to the task | Legislator → build | Save, when an escalation prompted it | The rule's diff; the task submits again | Code |
| Discard | Legislator → task's Dialogue | You press **Cancel** | A line saying so; the task stays escalated | You |

### Sign-off

Checks the whole endeavor together with whatever else reached `complete`, then lets you judge it. Code prepares, you decide.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Prepare (**join**) | Every task → sign-off | Every node built and current, nothing designed, scoped or built | Merges `complete` in, checks the rules match, runs every review command in a clean worktree | Code |
| Fix task | Sign-off → build (**loop**) | A check fails or merging `complete` in conflicts; or you press **Request fix** or **Fix instead** | A `<fix>` brief computed by code (what's wrong, files involved, the tasks that changed them); sign-off prepares again once it merges | Code, or you |
| Design wrong | Sign-off → Dialogue | You open a Dialogue on a node from the tree | As anywhere; the node goes stale | You |
| Sign off | Sign-off → publish | You press **Sign off** | `--no-ff` merge into `complete`; the endeavor branch and worktree are removed | You |

### Publish

Runs the project's procedure for the root's kind: `run` steps and `confirm` pauses. Not an agent.

| Connector | From → To | Fires when | Carries | Decided by |
|---|---|---|---|---|
| Confirm | Publish → you → publish | A `confirm` step | Its text; **Continue** runs the next step | You |
| Step fails | Publish → you | A `run` step fails or is stopped | Its output; **Retry step**, **Skip step** or **Abort** | You |
| Sync back | Publish → `complete` | A step moved HEAD past the start commit | Its commits brought into `complete` | Code |
| Shipped | Publish → (done) | The procedure finishes | The root, and everything it rode along with, is **shipped** | Code |
| Again | Aborted root → publish | **Publish again** (or **Mark shipped**) | Its kind's steps, from `complete`'s tip | You |

## Kinds of connector seen so far

A first pass at what the connectors above reduce to. The universal language needs each of these, or a way to build it from the others:

- **Handoff:** a pipe's output becomes another pipe's input (Answer, plan, task commit).
- **Loop:** back to an earlier pipe with what went wrong (checks fail, review fail, feedback on a plan). Some loop within one run (`submit`'s result), some resume a session (review notes).
- **Back-edge to design:** any agent can `reopen` a node, which pauses the work downstream and resumes or cancels it once the node is solved again, depending on **what** changed.
- **Fan-out:** one artifact becomes N parallel runs of the next pipe (a plan's tasks into build sessions).
- **Order between siblings:** parallel runs of one pipe wait on each other (`after`, `Depends on:`, shared `files`).
- **Join:** a pipe waits for a condition across many (fully designed; everything built and current).
- **Gate:** you decide before the connector fires (Plan build, Build plan, Sign off, Continue).
- **Escalation:** a counter crosses a threshold and routes to you.
- **Side channel:** a proposal lands somewhere for you to accept later (`suggest_rule`).
- **Broadcast:** one change reaches every branch in flight (a rule's Save).
- **Recursion:** a pipe creates more instances of itself (Split creates child Dialogues).

## The legislator and the plumber

Noted 2026-12-03. **The legislator stays a fixed agent, outside any pipeline**, and gains a sibling: **the plumber**, which builds pipelines, pipes and connectors with you, as the legislator builds rules. (Revised 2026-12-07: you build the pipeline, the plumber builds pipes; see [The plumber](#the-plumber).) Neither can be defined by the user, and neither sits in any pipeline.

**The principle: what edits configuration is never configuration.** Rules and pipelines are the user's dynamic pieces; the legislator and the plumber are what change them, so they stay fixed. If they were part of a pipeline, a broken pipeline could break the agent that fixes it. The same goes for the controls only you press (Save, override, Sign off).

That changes what the connector language has to plan for:

**1. Two tiers of connector.** The legislator and the plumber sit outside every pipeline, but every pipe has fixed connectors **leading out to them** (and to design), and **coming in from them**. No one wires these; they come with every pipe:

| Built-in connector | From → To | Today's version |
|---|---|---|
| Design wrong | Any agent pipe → Dialogue | `reopen` on a node |
| Rule wrong | Any escalation → legislator | **Change rule** in a task's Dialogue |
| Suggest a rule | Any agent pipe → legislator (through you) | `suggest_rule`; today only the review session has it |
| Pipe wrong | Any escalation → plumber, on that pipe | New: the loop doesn't converge because the pipe's prompt or tools are wrong. A missing or misplaced pipe is yours to fix in the Pipeline tab (revised 2026-12-07, see [The plumber](#the-plumber)) |
| Suggest a pipe change | Any agent pipe → plumber (through you) | New: as `suggest_rule`, a proposal for you to Accept |
| Rule change lands | Legislator → every pipe in flight (broadcast) | Save cherry-picks onto every endeavor branch |
| Pipeline change lands | Plumber → every pipeline in flight | New: see 3 |

The plumber wires only the user tier (handoff, loop, fan-out, order, join, gate, escalation). The built-in tier is the contract every pipe implements, which keeps each pipeline smaller and stops one from accidentally losing the way back to design or rules.

**So "wrong" has three destinations,** each with its own fixed fixer: the design (Dialogue), a rule (legislator), the pipeline (plumber). An escalation's choices are those three, plus guidance and override.

**2. Every pipe takes both kinds of rule** (decided 2026-12-03). No rule types tied to steps: any pipe can have **agentic** rules and **mechanical** rules. If a kind doesn't fit a pipe well, you just don't use it there; nothing forbids it. The legislator reads the pipeline to know which pipes exist. The boundary between the two fixers: **a pipe's base prompt, tools and connectors are the plumber's; what's injected into it as guidance or run as a check is the legislator's.**

- ~~**Consequence: checks move to every pipe's exit.** … the review session becomes the built-in runner of any pipe's agentic checks rather than a pipe of its own. To confirm.~~ Settled 2026-12-07, differently: see [How rules apply](#how-rules-apply).
- ~~Still to settle: what happens to a pipe's rules when the plumber renames or deletes the pipe.~~ See [A pipe's rules](#a-pipes-rules-when-its-renamed-or-deleted).

#### How rules apply

Decided 2026-12-07.

- **Agentic rules always guide.** An agentic rule attached to a pipe is injected into that pipe's agent's instructions, as build rules are today. It's never judged afterwards by a second agent, so a rule has no "guide or judge" field.
- **Mechanical rules run at the pipe's exit.** Each passes or fails (see [Rules on Sign-off](#finalization-whats-yours-and-whats-standard)). An agent pipe's offer goes through only once they pass, and failures come back to its agent in the same run, as `submit` works today. A mechanical pipe runs them at its end.
- **So there's no built-in reviewer.** Today's review session (a fresh agent judging a task's change against agent review rules) isn't machinery any more. **Independent review is a pipe you build:** an agent pipe after Build, acting on Build's artifact, whose rules guide what it judges. It offers approval when the change passes and throws a concern at Build when it doesn't, and the built-in escalation threshold limits the loop. Your pipeline keeps today's agent review by adding it: Dialogue → Scope → Build → Review → Sign-off → Publish.

**3. An endeavor runs a snapshot of its pipeline** (decided 2026-12-03). Live pipelines, and the plumber's edits to them, are in B-aide's program state. When a root starts, its pipeline is copied onto its worktree, and the root runs that copy to the end; a change to the live pipeline applies to roots started after it. A rule change can still reach roots in flight, since rules are read fresh at each step; a pipeline change can't, because a root may be sitting at a pipe the change removes.

- **The snapshot lives in the repo, next to the root** (decided 2026-12-03), committed on the endeavor branch with the root's files. So an endeavor runs the same pipeline on any machine, and the snapshot merges into `complete` at sign-off like the rest of its files: a record of how that root was run, read-only once it ships. A rule for a pipe the snapshot doesn't have is simply unused there.
- **Follow-up:** live pipelines in program state stay on one machine. Sharing them across machines would mean a pipeline repo of your own; not part of this design.

**4. A pipeline can't be invalid, and no run ends unhandled.** Two different things can go wrong:

- **An invalid pipeline:** a dead end, a loop with no limit, a fan-out never joined. Code's checks refuse to Save it, as `write_rule` refuses a bad rule, so an invalid pipeline never runs.
- **A run that fails:** an agent crashes, hits its turn or usage limit, a command fails, a check never passes. That happens in any valid pipeline. It isn't wired by the plumber: **every pipe has a built-in failed outcome** that goes to you with Retry, as [When a run fails](../agents.md#when-a-run-fails) does today. With the built-in tier, every possible outcome has a route, so no run is ever stuck with nowhere to go.
- **What checks can't catch:** a valid pipeline that's simply bad (a weak prompt, a loop that never converges). That's what the "pipeline wrong" escalation to the plumber is for, and what a dry run partly covers.

The checks on Save:

- ~~every outcome of every pipe is routed somewhere (the built-in outcomes count);~~ true by construction: the only outcomes are the verbs and the failed outcome, all routed by B-aide;
- ~~every loop names its limit, and where it goes when the limit is reached;~~ every loop is a concern, and the escalation threshold is built in;
- ~~every fan-out has its join, or ends the pipeline;~~ gone with fan-out (units only grow);
- ~~irreversible steps (merging into `complete`, publish) sit behind a gate;~~ the merge is fixed in Sign-off, approved by you; publish runs after it;
- a pipe's inputs match the artifacts its incoming connectors carry;
- every pipe is reachable from the entry.

Revised 2026-12-07; what's left, plus what later decisions added:

- ~~each pipe's input is an artifact type the pipe before it offers~~ Replaced 2026-12-08: pipes have no input or offer type to compare (Offers was dropped). What order can still get wrong is what a pipe takes in, which Applies to says: see [Which pipe can feed which](#which-pipe-can-feed-which);
- ~~a node pipe comes before the first consolidation~~ Folded in 2026-12-08: the first pipe is a node pipe, and only node pipes feed node pipes;
- ~~every pipe is reachable from the entry~~ Dropped 2026-12-08: in a linear pipeline every pipe is reachable;
- ~~pipes after Sign-off are mechanical, apply to the root's artifact, and have no `throw_concern`~~ Dropped 2026-12-07: pipes after Sign-off are any kind; a concern from one can only target its own run, since nothing upstream is left ([Finalization](#finalization-whats-yours-and-whats-standard)).

And a `try_pipeline`: a dry run with stubbed pipes that walks every route, the way `try_rule` runs a command on a sample (`try_rule` is gone since 2026-12-10, see [How the legislator changes a rule](#how-the-legislator-changes-a-rule)). (Revised 2026-12-07: a view for you, What happens if, see [The plumber](#the-pipeline-tab).)

**And a constraint on the plumber itself:** like the legislator, only you start it and only your Save makes its change take effect. A pipeline never edits itself.

## Consolidation: three verbs

Proposed 2026-12-03, for **linear pipelines only** (no branching) in this version. Decided 2026-12-07: the three verbs, the artifact (1), who approves (3), and how a concern resumes (4). Everything a pipe does to the pipeline is one of:

- **Controls from the app:** start, stop, pause.
- **`offer_approval`** (MCP): the pipe believes its work is solved. Approval passes an **artifact** forward to the next pipe.
- **`throw_concern`** (MCP): back to an earlier stage, with an artifact saying what's wrong.

### Against reality

Every connector in the inventory above, mapped onto the three verbs:

| Today | As a verb | Holds? |
|---|---|---|
| You write in a Dialogue | start (the first message), then messages into a running conversational pipe | Needs **message** as an input to a running pipe |
| `finalize_answer` | `offer_approval`, artifact: the Answer | ✓ |
| `finalize_sections` (Split) | `offer_approval`, artifact: child nodes, each starting the pipeline | ✗ **cardinality**, see 2 |
| `reopen` another node | `throw_concern` | ✗ **target**: a different node, not this one's previous stage |
| Fully designed + Plan build | Approval of the design pipe, once all leaves approve | ✗ **cardinality**: waits on the whole subtree |
| `submit_plan`, then Build plan | `offer_approval`, artifact: the plan; you approve | ✓ |
| Feedback on a plan | You decline the approval, with your words | Needs **decline** as your answer to an offer |
| Build plan starts N build sessions | Approval hands each task to its own build instance | ✗ **cardinality**: one artifact, N runs |
| Tasks waiting on each other | Order within those N runs | ✗ **cardinality** |
| `submit` and its checks; conflicts | `offer_approval`, refused until the exit checks pass (failures are the result) | ✓ checks at every pipe's exit |
| Review session pass or fail | The agentic part of the same exit checks | ✓ |
| Integrate when checks pass | The approval, given by code rather than you | Needs **who approves** |
| Build or review `reopen` on a node | `throw_concern` | ✗ **target**: two or three stages back, not the previous one; and how work resumes after it |
| Build stuck; escalation threshold | Pause and talk with you, in this pipe | Needs **ask you**, distinct from a concern |
| Override, Change rule | Your controls on a check; the built-in route to the legislator | ✓ built in |
| Sign-off prepares once all tasks merge | Next pipe starts once every instance approves | ✗ **cardinality** (the join) |
| Fix task at sign-off | `throw_concern` from sign-off back to build, artifact: the fix brief | ✓ and answers the open question: fix tasks are build entered by a concern |
| Sign off | `offer_approval` (code prepares), you approve, artifact: the merge | ✓ |
| Publish `confirm` step | An approval in the middle of a mechanical pipe, or a pipe boundary | Small: split publish at each confirm, or let a step be an approval |
| Publish step fails; Retry, Skip, Abort | The built-in failed outcome | Needs **skip** among its answers |

**The verdict: the three verbs hold, and reality adds five things.**

**1. The artifact is files in git, plus a short manifest.** That's already how every handoff works: the Answer is written into the node's file, the plan is `<id>.build.md`, a task is a commit. So an approval carries **a commit** (what the pipe wrote) and **a manifest**: a summary (the list of items, once meant for a pipe running once per item, went with [one session per batch](#one-session-per-batch)). The next pipe's first message is assembled from the artifact by its template, as today's first messages are assembled. The validation code does today (`submit_plan` refusing a cycle, an unknown node, a node in no task) becomes **mechanical exit checks**: the same mechanism as every other check, with B-aide shipping the ones that know its own formats. (Revised 2026-12-09, your call: with the tree tools writing the node and `offer_approval` taking only a summary, what's left is a plain check in code on a node pipe's offer, not shipped rules; see chunk 5 of [the build plan](../pipeline-build.md).)

**2. Cardinality: a linear pipeline still changes its unit of work.** Design runs per node, scoping per subtree, build per task, sign-off and publish per root. That isn't branching: every pipe still has one next pipe, but it may run a different number of times. Each pipe needs a **runs per** setting:

- **node:** once per node; a Split creates child nodes, each running from the first pipe;
- **subtree / root:** once, after every node beneath has approved this stage (the join);
- **item:** once per item in the incoming manifest, in the order the items declare, each in its own worktree; the pipe approves when every instance has (the join again).

This is required, not a nice-to-have: without it, today's pipeline can't be built (one build session per plan would lose per-task worktrees, parallel checks and the per-task fix loop).

Superseded 2026-12-06: **item is dropped.** Every pipe runs one session per node, sub-tree or root, and your pipeline changes to fit (see [One session per batch](#one-session-per-batch)).

**3. Who approves.** Each pipe says whose approval moves its artifact on: **you** (scoping's plan, sign-off), **automatic once the exit checks pass** (a build task), or **agreed in conversation** (Dialogue finalizes once you've agreed, and you can still decline). Revised 2026-12-07: two values, see [the settings](#so-three-settings).

**4. `throw_concern` names a target, and says how work resumes.**

- **Target:** any earlier pipe, not only the previous one (build throws to design, past scoping), and any node, not only its own (scoping reopens a node outside its subtree). In a linear pipeline every earlier pipe is still upstream, so this isn't branching.
- **The thrower pauses** with its work kept, as a task does after `reopen` today.
- **Resuming:** once the target approves again, the change flows forward. Today code decides how: only Answers changed, so the task comes back with the diffs and scoping is skipped; the structure changed, so scoping revises. Generically, each pipe in between receives **what changed** and either passes its earlier artifact on unchanged or revises it. Whether that decision is code's (a mechanical rule per pipe) or the pipe agent's (costing a run each time) is to settle. Proposed 2026-12-04: code's, see [Resuming after a concern](#resuming-after-a-concern).

**5. Two answers you give, besides start, stop and pause:**

- **Ask you** (`ask_user`, or a concern whose target is you): the pipe pauses and talks with you in place, as a task's Dialogue does today, without leaving its stage. Code raises it too, when a rule reaches the escalation threshold. Your answers there are guidance, an override, or a route to the legislator or plumber.
- **Decline** an offered approval, with your words: the pipe gets them and goes on (feedback on a plan, "not yet" in a Dialogue).

And the built-in failed outcome needs **Skip** among Retry and Abort, for mechanical steps.

### Open from consolidation

- ~~How work resumes after a concern: code's rule per pipe, or the agent's judgment (4)?~~ Proposed: code's rule, with a per-pipe setting; judgment stays with the resumed thrower. See [Resuming after a concern](#resuming-after-a-concern).
- ~~Is `ask_user` its own verb, or `throw_concern` targeted at you?~~ Proposed: a concern at the thrower's own run. See [The rest of consolidation](#ask_user-is-a-concern-at-the-throwers-own-run).
- ~~Publish's `confirm`: a step that is an approval, or a pipe boundary?~~ Proposed: a step, the mechanical form of asking you. See [Sign-off and publish](#sign-off-and-publish).

## Cardinality: where a pipe applies

Worked 2026-12-03. Proposal: a dropdown on each pipe, **Applies to: node / sub-tree / root**. Your pipeline, as proposed:

| Pipe | Applies to | Waits for |
|---|---|---|
| Dialogue | node | Nothing: each node has its own |
| Scope | sub-tree | Itself and every node below it approved by Dialogue |
| Build | sub-tree | Scope approved on every node below it |
| Review | sub-tree | Every node below it built |
| Publish | root | As for a sub-tree, and the node has no parent |

### What the dropdown gets right

- **The wait is implied, not configured.** In a linear pipeline, a pipe applied at a node waits for the previous pipe's approval on every node it covers: itself (node), itself and everything below (sub-tree). **Root is a sub-tree at a node with no parent.** So the dropdown alone gives every row's "Waits for" column; no per-pipe gate settings.
- **Approvals are recorded per node.** For that wait to be checkable, a pipe's approval marks every node it covered: Scope's approval marks each node in the sub-tree as scoped, and so on. That's the generic form of what code does today for build, a `B-aide-Node:` trailer per node on the task's commit. Generically: each approval is a commit whose trailers name the pipe and every node it covers, and a node's stage is read from git, as states are today.
- **Stale comes for free.** A node's approval by a pipe is **current** only if it's newer than its approvals by every earlier pipe. Reopen a built node's Dialogue and change its Answer, and its Scope, Build and Review approvals all go stale at once. Today's stale state is this rule for build alone.

### Sub-tree, defined

Revised 2026-12-03, in your words. Take pipes A, B (both per node) and C (sub-tree). **C can start at a node once that node and every node below it has B's approval, or is already past it.** C then works on them as **one batch**.

The caveat that makes it work: **some nodes below may already be past C.** Say the parent and child X are B-approved, and child Y is already C-approved (from its own batch earlier). C at the parent batches the parent and X, and gets Y as context only: Y is past C, so the batch has nothing to do for it. Precisely:

- **The wait:** every node in the sub-tree has a **current** approval from B or any later pipe.
- **The batch:** the nodes whose approval by C is missing or stale. Everything else in the sub-tree is context.
- **No overlap:** C can't start while any node in the sub-tree is in a run of C or a later pipe (Y's own batch still building, say).

That's what Plan build does today, generalized: it covers every node that's unbuilt or stale, and built, current nodes are context. Root is the same at a node with no parent.

### What it doesn't handle: tasks

Sub-tree says **which nodes** a run gathers. Tasks are a different question: **how many sessions** a batch becomes. Scope's artifact is a list of tasks, and a task isn't a node: one task builds several nodes, and a batch becomes however many tasks Scope judges. As a plain sub-tree pipe, Build would be one session for the whole batch, losing per-task worktrees, parallel tasks and the per-task fix loop. So a second setting, separate from the dropdown:

- ~~**Runs as: one session / one session per item.**~~ Dropped 2026-12-06, see below.

### One session per batch

Decided 2026-12-06. **Every pipe runs as one session over the nodes it applies to**, never as one session per item of an artifact. Scope is one atomic response to a sub-tree, and Build is one session that builds the batch Scope planned. Scope's plan stops being a list of tasks to start sessions for: it becomes the brief one Build session works from, with the order and grouping as guidance inside it.

- **Why:** items were the one place a session's scope wasn't a piece of the tree. An agent decided how many sessions a batch became, and everything after that had to follow its decision. Dropping them removes fan-out, order between siblings, joins inside a pipe, and the rule for cancelling a thrower whose item disappeared (see [Resuming](#resuming-after-a-concern)).
- **What your pipeline gives up:** parallel tasks; a session's context and cost staying small (one session builds the whole batch, and every call re-sends its growing context); and checks and review at `submit` scoped to one task's change. All three have the lever sizing already uses: where you press Plan build. Small sub-trees give small sessions.
- **This changes [the requirement](#the-requirement) on purpose.** Your current pipeline isn't buildable as it stands: you chose to change it so the pipeline builder stays simple. Per-item fan-out can come back later as an option; nothing in the settings rules it out.

**And a pipe after a sub-tree pipe takes that batch, not a fresh one.** Build doesn't gather its own nodes: it builds the batch Scope approved, via Scope's artifact. Otherwise you could start Build on a child of a node scoped as a whole and build part of a plan. Today's Build plan is pressed on the plan, not on a node, for this reason. So Applies to also offers **same batch as the previous pipe**, and "start on your press" means pressing on that artifact.

### Units only grow coarser

Decided 2026-12-07, in your words; replaces the same day's proposal to fan a node pipe out over a consolidated batch. **A sub-tree or root pipe is a consolidation: its artifact becomes the new unit of work.** A node pipe after it acts on that one artifact, as if it were a node. So the unit a pipeline works on starts as a tree node and can only grow: node, then a sub-tree's artifact, then the root's. Nothing ever fans back out. This is a rule about what you may sequence, not a mechanism.

In your pipeline: Dialogue works per tree node; Scope consolidates a sub-tree into a plan; Build is a node pipe, so it runs once, on the plan.

**Against the fan-out idea:**

| | Units only grow | Fan out per node after a consolidation |
|---|---|---|
| Build sessions per plan | One | One per node |
| Order between runs | None needed | From `Depends on:` |
| Conflicts between runs | None: one worktree | The integration loop sends each back |
| Grouping nodes built together | The plan says so; one session does it | Must be one node, decided in Dialogue |
| Parallelism, small contexts | Lost (size by where you press Plan build) | Kept |
| What the plumber has to explain | "After a consolidation, a node pipe works on its artifact" | Fan-out, order and a join |

Fan-out buys back what [one session per batch](#one-session-per-batch) gave up, and costs the machinery that decision was made to drop. Units-only-grow keeps that decision whole.

**What it simplifies:**

- **"Same batch as the previous pipe" isn't an option of its own any more.** It's what a node pipe after a consolidation means. Applies to is node, sub-tree or root, where node means the current unit. (Revised 2026-12-08: that second meaning of node is its own value, **artifact**; see [the settings](#so-three-settings).)
- **Build can't be started on part of a plan**, since its unit is the plan, not a tree node. That was the reason for "same batch" in the first place.
- **Approvals per node still work:** an approval of a consolidated unit is recorded on every tree node it covers, so stale still comes for free.
- **[Resuming](#resuming-after-a-concern) needs no change:** a concern from Build targets a tree node; once it's approved again, the consolidation that holds it redoes as a patch, and the thrower (one session on the plan) resumes.

### Your pipeline, in the settings

Revised 2026-12-07. Today's review splits in two: its **review commands** become mechanical rules at Build's exit, and its **agent review** is a Review pipe of its own, since agentic rules only guide (see [How rules apply](#how-rules-apply)). With one session per batch (2026-12-06) and units that only grow (2026-12-07), your pipeline is:

| Pipe | Applies to | Starts | Approves |
|---|---|---|---|
| Dialogue | node | manually (your first message) | you (in conversation) |
| Scope | sub-tree | manually (Plan build) | you (Build plan) |
| Build | artifact: Scope's plan; mechanical rules at its exit | automatically, on your approval of Scope | automatically, once its rules pass |
| Review | artifact: Build's; throws a concern at Build on a failure | automatically | automatically |
| Sign-off (built in) | root | automatically, once everything is built | you (Sign off) |
| Publish | artifact: the root's (mechanical) | automatically, on your approval of sign-off | automatically, when the last step finishes |

### So: three settings

Revised 2026-12-06 (Runs as dropped); 2026-12-07 (Approves added).

- **Applies to:** node, artifact, sub-tree or root (revised 2026-12-08, your call; was node, sub-tree or root, with node meaning a tree node or the artifact of the last consolidation). Each says what the pipe takes in, and every pipe puts out one artifact per run:
  - **node:** one tree node, before anything has consolidated it (Dialogue);
  - **artifact:** one artifact, the previous pipe's (Build after Scope, Review after Build, Publish after Sign-off, or a per-node review after Dialogue);
  - **sub-tree, root:** consolidations; they gather everything beneath the node they're pressed on, tree nodes or earlier artifacts, into one artifact (Scope, Sign-off).
- **Starts: automatically / manually**, a toggle on every pipe (decided 2026-12-06). Automatically: once its wait is met. Manually: your press, which can carry a message (your first message in a Dialogue; see [Conversational is wording](#conversational-is-wording-not-a-field)).
- **Approves: you / automatically** (decided 2026-12-07). Automatically: once its rules pass. You: an Accept. "Agreed in conversation" isn't a third value: in a conversational pipe, your words agreeing are your approval, and the agent offers it when it reads them as one; a mechanical pipe can only take a press.

#### Which pipe can feed which

Decided 2026-12-08, your call. Code checks each pair of neighbours on Save:

| From \ To | node | artifact | sub-tree | root |
|---|---|---|---|---|
| node | ✓ | ✓ | ✓ | ✓ |
| artifact | | ✓ | ✓ | ✓ |
| sub-tree | | ✓ | | ✓ |
| root | | ✓ | | |

- **The first pipe is a node pipe:** nothing else can design a tree node, and a consolidation first would gather nodes nobody has designed.
- **So node pipes always come first,** and they're exactly the pipes that get the tree tools.
- **No sub-tree straight after a sub-tree.** Pressing one sub-tree pipe at two places in the tree needs nothing of the kind: Scope at V, after X's sub-tree was scoped and built, plans V and its unbuilt children, with X's nodes as context ([Sub-tree, defined](#sub-tree-defined)). A second sub-tree pipe right after the first was judged not needed.
- **After a root, only artifact pipes:** nothing wider is left to gather.

Everything else (what it waits for, which nodes it covers, staleness, overlap) follows from those, the pipeline's order, and approvals recorded per node. A fourth, Takes a change, was proposed and dropped 2026-12-07: see [Resuming after a concern](#resuming-after-a-concern).

## Resuming after a concern

Decided 2026-12-07, in your words; replaces 2026-12-04's carry-or-revise rule and its Takes a change setting. **After a concern is resolved, every pipe from the target down to the thrower redoes its work, as a patch.** No setting, no conditions.

### The rule

- **A concern names a target** (a pipe, and nodes), and the thrower pauses with its work kept.
- **Once the target approves again, every pipe between them redoes,** in order, down to the thrower. None judges whether the change touches it, and code doesn't either.
- **Redo means patch, not start over.** Each pipe gets its earlier artifact plus what changed upstream (the diffs) and revises, as a plan revision works today ("an earlier plan plus what's new"). A scoping session patching a plan for one changed Answer re-reads little, so redoing costs a short run, not a full one.
- **The thrower resumes last**, with what changed and its own work so far.
- **An approval that changes nothing makes nothing stale.** If the target approves its earlier artifact unchanged (the Answer was right after all), nothing redoes and the thrower resumes with the target's words. Staleness compares content, as today's stale compares an Answer with its build commit.

**Why not carry unaffected work forward:** it would save one short run per pipe in between, at the cost of a setting every pipe needs, conditions code has to check, and pipe designs that are harder to reason about. Redoing down the chain is the rule anyone can predict.

~~**Open:** a pipe that redoes because of a concern, and starts manually (Scope), would wait for your Plan build press on every Answer fix mid-build. Whether a redo honours Starts, or starts automatically because you already started this chain once, is still to settle. Its Approves setting applies either way: you Accept the patched plan.~~

**A redo starts automatically; Starts is for a pipe's first run on a unit.** Decided 2026-12-07.

- **Why:** pressing Start means "spend a run on this now". In a redo you already said so once, a thrower is paused waiting, and the redo is a short patch. A second press would only ask you the same thing again.
- **Approves still applies**, and that's where you look: Scope's patched plan waits for your Accept, with the diff against the plan you accepted before.
- **An unchanged patch needs no Accept.** If the redo offers exactly the artifact you already accepted, there's nothing new to approve, and it passes on. That's [an approval that changes nothing](#the-rule), applied to every pipe in between, not only the target.
- **Stale without a thrower still waits for Starts.** Reopen a built node's Dialogue on your own (no concern, nothing paused) and Scope doesn't start by itself: the node shows stale and waits for your press, as today.

In your pipeline: Build throws at Dialogue on Refund emails. You agree "send from the webhook" in the Dialogue. Scope starts by itself and patches the plan; you see one Accept with the plan's diff (or none, if the plan didn't change); Build resumes. Today you'd see no step at all, since scoping is skipped; this costs one short Scope run and, at most, one press.

### Against your pipeline

The Refunds sub-tree: four leaves (Refund API, Ledger entries, Refund emails, Refund dialog), planned by Scope, being built by one Build session.

**An Answer changes mid-build.** The Build session finds that Refund emails' Answer says "send from the API", but Stripe confirms a refund only in its webhook. It throws at Dialogue on Refund emails.

| Step | What happens | Today |
|---|---|---|
| Build pauses | Its worktree is kept | ✓ |
| Dialogue approves Refund emails again: "send from the webhook" | Its Scope approval goes stale | |
| Scope | Redoes: patches the plan with the Answer's diff (likely: no change but a note) | Today scoping is skipped |
| Build (thrower) | Resumes with the Answer's diff, the plan's diff and its work so far | ✓ |

**The structure changes.** The concern is on Refund dialog, and in Dialogue you split it into Full refund button and Partial refund form. Same steps: Scope patches the plan with two new nodes, and Build resumes with its batch grown by them. Nothing is cancelled.

**A concern from Sign-off: the design is wrong.** Everything is built. You open a Dialogue on Ledger entries from the sign-off page.

| Step | What happens | Today |
|---|---|---|
| Sign-off pauses | Nothing to keep: the preparation is code's | ✓ |
| Dialogue approves Ledger entries again | Its Scope and Build approvals go stale | ✓ it shows stale |
| Scope | Redoes: patches its plan for the changed node | ✓ Plan build on the stale node |
| Build | Redoes: builds the patch | ✓ |
| Sign-off (thrower) | Prepares again once every node is built and current | ✓ |

**A concern from Sign-off: a fix.** A rule fails at sign-off (or you press Request fix). That's a concern from Sign-off at Build that **brings its own input**, the fix brief, instead of naming nodes. No pipe lies between them. The fix covers no nodes, so approving it makes nothing stale (no `B-aide-Node:` trailer, as today); once it merges, Sign-off resumes and prepares again. **So a concern can name nodes, or bring the input for a run of its own.**

## The rest of consolidation

Proposed 2026-12-04, one question at a time. Decided 2026-12-07: asking you, and Dialogue not being fixed.

### `ask_user` is a concern at the thrower's own run

It isn't a fourth verb: **`throw_concern` targeted at the thrower's own run** asks you, in place. Today's `reopen` already works this way: a node's ID means the design is wrong, and the task's ID opens the task's Dialogue. Everything in [Resuming](#resuming-after-a-concern) holds trivially: nothing lies between target and thrower, nothing goes stale, and the thrower resumes with your words.

- **You answer** with guidance (your reply), an override, or a route to the legislator or the plumber. These are your controls in that conversation, as they are today.
- **Code throws the same concern** when a rule reaches the escalation threshold.
- **So every agent pipe can open a conversation on its own run** (the task's Dialogue, made general), even a pipe that isn't conversational otherwise. Feedback on Scope's plan is the same conversation started from your side, by declining the approval it offered.

### Sign-off and publish

Proposed 2026-12-06; replaces 2026-12-04's "Publish's `confirm` is a step". **Two pipes, with the merge into `complete` as the boundary between them** (decided 2026-12-07; whether Sign-off is fixed: see [Finalization](#finalization-whats-yours-and-whats-standard)).

| | Sign-off | Publish |
|---|---|---|
| Applies to | root | artifact: the root's |
| Starts | automatically, once every node is built and current | automatically, on your approval of sign-off |
| Kind | code merges `complete` in and checks the rules match; an agent too, only if agentic rules are attached ([Sign-off's rules](#sign-offs-rules)) | mechanical: code runs the root's publish kind, step by step |
| Exit checks | its mechanical rules, in a clean worktree on the merged result | none |
| Approval | yours: **Sign off**, the built-in merge into `complete` | automatic, when the last step finishes: the root is **shipped** |
| Can throw concerns | yes | no |

**Sign-off is a mechanical pipe whose work is mostly its exit checks.** Every control on today's sign-off page is one of the verbs:

- **A check fails while preparing:** code throws a concern at Build that brings its own input, the fix brief (see [Against your pipeline](#against-your-pipeline)). The same for a conflict merging `complete` in.
- **Request fix, Fix instead:** your concern at Build, with your words or the overridden rule as the brief.
- **Opening a Dialogue on a node:** your concern at the pipe that writes Solutions, on that node.
- **Sign off:** your approval of its offer. Its approval is the merge into `complete`, the one built-in move a pipeline places once (see [Integration](#integration-is-part-of-every-approval)).

**Publish can't throw a concern, and no pipe after the merge can.** The endeavor branch is gone once the merge lands, and a change after sign-off is a new root, so there's nowhere upstream to send one. A failing step goes to you instead, as today: it works outside the endeavor branch, where no build session could help. Not a Save check (revised 2026-12-07): a pipe after the merge simply has no earlier pipe to target, so its concerns can only ask you.

**A `confirm` step is the mechanical form of asking you.** An agent pipe asks you by throwing a concern at its own run, and you answer in words. A mechanical pipe asks by pausing at a `confirm` step, and you answer with its buttons: **Continue** (go on) or **Abort** (stop the pipe). So `confirm` is a step, not a pipe boundary, and needs no new verb.

- **The boundary decides it.** Publish rules belong to the legislator, and a root's kind is chosen per root; pipes belong to the plumber. If each `confirm` split publish into pipes, a rule would reshape the pipeline, and two roots on the same snapshot would run different pipelines.
- **A failing step** is the built-in failed outcome, whose answers for a mechanical pipe are Retry step, Skip step and Abort.
- **Publish again** is the app's start on an aborted Publish; **Mark shipped** is your approval of it without running the rest.

**The sign-off page becomes sign-off's artifact** (decided 2026-12-07, your proposal). Today's page is a hand-built UI. In the pipeline, sign-off offers an approval like any pipe, and code generates its artifact from the run. The commit is the endeavor merged with `complete`; the manifest is the report (what pressing does, what's worth reviewing, the completed plans, the diff, the checks). You review it in the same approval view that every pipe approved by you uses, and **Sign off is that view's standard Accept**. Scope's plan and Build plan work the same way. Left to settle: declining. Declining an agent pipe sends it your words, but sign-off is mechanical, so declining it has to say where your words go (Build for a fix, the design pipe for a node). Those are today's Request fix and opening a Dialogue from the tree.

**Why not one pipe, as today's one press is one flow?** The press stays one press: approving sign-off starts Publish automatically. The pipes are split because they differ in kind: sign-off can send work back, publish can't, and the merge between them is the point after which nothing can.

### Finalization: what's yours and what's standard

Decided 2026-12-07. **Every pipeline needs the merge into `complete`.** Even a root with no code ends with Answers in `b-aide/` on its endeavor branch, and the branch has to end somewhere. So the question isn't whether a pipeline finalizes, but who designs how.

**Sign-off is a built-in pipe, in every pipeline exactly once:** placed by B-aide, not drawn by you. It's a pipe piece, unlike the legislator and the plumber, which sit outside every pipeline and only build rules and pipelines. What they share is only that you can't redefine them. A pipeline is then your pipes, Sign-off, then your pipes after the merge.

| Standard (B-aide's) | Yours |
|---|---|
| Where it sits: at root, last pipe on the endeavor branch | Which pipes come before it (a whole-endeavor agent review at root, say) |
| What it does: merge `complete` in, check the rules match, set up a clean worktree on the merged result, then the `--no-ff` compare-and-swap merge on your Accept | Its rules, added through the legislator as on any pipe, run in that worktree before your Accept |
| Its artifact: the generated report | Which pipes come after it, and whether there are any |
| Starts automatically (preparing costs nothing) | |
| Approved by you, with the standard Accept | |
| The last pipe that can throw concerns | |

**Why fixed, not a move you place on a pipe of yours:**

- **Nothing in it is a judgment you'd design differently.** Each part exists to keep B-aide's own guarantees: `complete` merged in first, rules identical on every branch, a clean checkout for whatever runs there, one merge commit per sign-off. Making them configurable only makes them breakable.
- **What you'd want around it is already possible** as ordinary pipes: an agent review of the whole endeavor before it, publishing after it.
- **The Save checks get simpler.** "Exactly one merge, at root, approved by you" stops being something to check; it's true by construction.

**Rules on Sign-off** (decided 2026-12-07, your call). Sign-off is locked to the plumber and open to the legislator, which is the boundary already drawn for every pipe: base prompt, tools and connectors are the plumber's; what's injected as guidance or run as a check is the legislator's. Here the plumber's half is fixed by B-aide, and the legislator's half works as anywhere.

- **Sign-off runs only the rules attached to it**, after the merge-in and before your Accept. Nothing from earlier pipes is re-run by default. Re-running every mechanical rule would assume each one is a check; once any pipe can take mechanical rules, some are steps that change things (adding a footer to a PDF), and running those again does the work twice.
- **Your pipeline keeps today's behavior by attaching its checks to Sign-off:** the mechanical rules that were review commands run on the merged result, as "run every review command" does today. Checking the whole with what else reached `complete` becomes your choice, not B-aide's assumption.
- **Rules that only make sense on the whole** go there too: an end-to-end suite too slow to run per batch, a bundle-size budget, a migration-order check across endeavors.
- ~~**Agentic rules don't apply to Sign-off:** it has no agent to guide.~~ Revised 2026-12-07: Sign-off takes both kinds, see [Sign-off's rules](#sign-offs-rules).

**What this brings up** (decided 2026-12-07):

- **Mechanical rules are one kind** (decided 2026-12-07; rejects the same day's proposal to split them into checks and steps). A mechanical rule passes or fails, and B-aide doesn't care whether it reviews or changes something: whatever it changes in the worktree is part of the pipe's work and committed with it. What a rule does, and whether it's safe to run again, is yours. That keeps rules to one kind and no extra field. At Sign-off, changes land before the report is generated, so what you Accept includes them.
- **A rule can apply to several pipes** (decided 2026-12-07). Otherwise "run Build's checks again at Sign-off" means keeping copies of each. Each pipe it sits on lists it in its `rules:`; see [a pipe's rules](#a-pipes-rules-when-its-renamed-or-deleted).

**After the merge** (revised 2026-12-07): pipes apply to the root's artifact and run from `complete`. Their concerns can only ask you. Any kind is allowed (see below). With none, a root is shipped once it's signed off.

~~Still open: whether an agent pipe should ever follow the merge (release notes, say), and how its output would be checked.~~

~~**No agent pipe after the merge; agent work that finalizes goes before Sign-off.**~~ Rejected 2026-12-07, your call: a rule that only forbids would block someone's use case, and nothing in the machinery needs it.

**Any pipe may follow the merge, agent or mechanical** (decided 2026-12-07). What follows from the machinery, with no extra rule:

- **Its approval lands on `complete`**, the branch it works from, as every approval lands on the branch its pipe works on ([Integration](#integration-is-part-of-every-approval)). Approved by you, you review it first; approved automatically, its rules are its only check. That's your choice in its settings, as for any pipe.
- **Its concerns can only ask you**, because there's no earlier pipe left to send one to.
- **Release notes** can go either side: before Sign-off (in the report you Accept, able to send work back) or after it (seeing everything that rides along in the same Publish). Your pipeline chooses.

### Dialogue isn't fixed; the tree is

This settles the first item under [Open](#open).

- **An Answer and Sections are `offer_approval` artifacts** (decided 2026-12-07). There's no `finalize_answer` or `finalize_sections` of their own: a pipe offers approval with an artifact of type Answer or Sections, and exit checks that B-aide ships validate each type. The child tools (`create_child`, `update_child`, `delete_child`) are how a pipe builds a Sections artifact before offering it. The plumber can give these to any agent pipe that applies to a tree node. A Split's children start at the first pipe.
- ~~**Check on Save:** some node-level pipe before the first pipe that isn't node-level produces a Solution. The sub-tree wait needs every leaf solved, and without such a pipe no leaf ever would be.~~ Gone 2026-12-07 with solved as a state: the sub-tree wait is approvals, see [No Offers field](#no-offers-field-every-artifact-is-a-commit).
- **"Design wrong" targets that pipe.** The built-in connector becomes `throw_concern` at whichever pipe writes Solutions, on the node.
- ~~**Conversational is a property of an agent pipe:** it waits for you on every turn. For such a pipe, "on your press" means your first message.~~ Proposed 2026-12-07: it's how the base prompt is worded, see [Conversational is wording](#conversational-is-wording-not-a-field).
- **Auto-starting a node's first pipe** spends a run on every child of a Split. That's allowed, and the plumber says so when you set it. Your pipeline's first pipe is conversational and starts on your message, so nothing is spent until you write.

### You're a property, not a pipe

Decided 2026-12-07 (proposed earlier, assumed since). A question about **what the plumber offers you to build with**, not about how you see your role. Two ways a pipeline could model where you act: a "You" block you place between pipes (a gate pipe), or settings on each pipe. Proposed: settings. **The pipeline holds no "You" block; each pipe has toggles for where it waits on you** (manual or automatic, approved by you or automatically). Each pipe says where you come in, through its settings and the verbs:

- **Starts manually:** you start it (Plan build starts Scope).
- **Approved by you:** you approve what it offers (Build plan approves Scope's plan; Sign off approves sign-off).
- **It asks you:** a concern at its own run, or a `confirm` step.
- **You decline:** feedback on a plan, "not yet" in a Dialogue.

Your pipeline drawn the other way would be Dialogue → Scope → **You** → Build → Sign-off → **You** → Publish. Each You box would be a pipe that does no work, yet it would need everything a pipe needs: approvals of its own recorded on every node, its own staleness, its own place in a concern's path. Your judgment happens *on* a pipe's output, so it's a setting of that pipe. Sign-off is a pipe because code prepares something there (the merge-in and the clean checks); your judgment is its approval.

### Integration is part of every approval

Decided 2026-12-07.


- **An approval lands its commit on the endeavor branch**, as a compare-and-swap advance. If the tip moved, the commit is re-applied and its mechanical exit checks run again, as `submit` does today. For Dialogue that's the writeup commit; for Scope, the plan's commit on Build plan; for Build, today's integrate. One rule for every pipe, so any pipe working in its own worktree gets the guarantee build tasks have today.
- **Merging into `complete` isn't an ordinary approval:** it ends the endeavor branch. Proposed 2026-12-07: it belongs to a built-in Sign-off pipe in every pipeline, see [Finalization](#finalization-whats-yours-and-whats-standard). Pipes after it work from `complete`, not the endeavor branch.

### A pipe's rules when it's renamed or deleted

Decided 2026-12-06; revised 2026-12-07, since a rule now chooses its pipes rather than belonging to one. Revised again 2026-12-07: the pipe lists its rules, see [Where rules live](#where-rules-live). Deleting a pipe then deletes only its list; rules it named become unattached with no rule commit.

- **Every pipe has a stable ID**, separate from its name, and rules name pipes by it, so a rename costs nothing.
- **A rule is written first, then attached to pipes:** New rule, write it up, then tick it on each pipe's page. The pipe lists it in its `rules:` list; the rule names no pipes.
- **Deleting a pipe deletes no rules.** Only the pipe's `rules:` list goes, and a rule no other pipe lists is **unattached**: kept, awaiting the right pipe, and shown as such in the Rules tab. The warning on delete names the rules that become unattached.
- ~~**Taking a pipe off a rule's list is a rule commit**~~ (superseded: pipes list their rules), made the way the legislator's Save makes one (onto `complete`), since rules are the project's and the pipeline is in program state.
- ~~**Roots in flight** whose snapshot still has the pipe run it without those rules, as any rule change reaches work in flight.~~ Corrected 2026-12-10 (chunk 10): a pipe's insides are read from `complete`'s tip, so a root sitting at a deleted pipe can't run it at all. **Delete pipe is refused while an unsigned root's snapshot lists the pipe**, naming those roots. Revised 2026-12-10 (chunk 11, your calls): refused while an *open* endeavor's snapshot lists it (open until every pipe in its snapshot has approved, so a Publish still to run after Sign-off holds it), and while a project pipeline lists it: take it off the row first.
- **Pipes are their own kind of thing, with their own tab** (decided 2026-12-10, your call): the tabs are Rules, Pipes, Pipelines, in that order. A pipeline only references pipes; taking one off a pipeline's row removes the reference, with no warning. Creating and deleting a pipe, and the warning naming the rules left unattached, are on the Pipes tab.
- **Renaming or deleting a rule rewrites the lists that name it** (decided 2026-12-10, your call): the legislator's Save rewrites the `rules:` list of every pipe that names the rule, in the same commit (and `attachments.json` for your own rules). A deleted rule leaves no dangling name, and a renamed one stays attached.

## What a pipe holds

Decided 2026-12-07, your call. Offers was dropped the same day (see [No Offers field](#no-offers-field-every-artifact-is-a-commit)), and Conversational is wording, not a field (see [Conversational is wording](#conversational-is-wording-not-a-field)). Today each agent's makeup is spread over code (`server/prompts/<agent>.md`, its tool role, its first-message template) and settings (`agents.<agent>.*`). A pipe gathers what's yours into one form; what keeps B-aide's guarantees stays B-aide's and comes with every pipe.

### Every pipe

| Field | What it is |
|---|---|
| Name | Shown everywhere; rename freely |
| ID | A slug made from the first name (`scope`), never changed. Rules name pipes by it |
| Kind | **Agent** or **mechanical** |
| Applies to, Starts, Approves | [The three settings](#so-three-settings) |
| Colour | Any colour, from a plain colour picker; tints the node's header and its icon while the node is on this pipe. Applied as a style, never a Tailwind class (decided 2026-12-09) |
| Icon | A lucide icon, picked by searching lucide's own list and previewing from its CDN; the chosen SVG is saved as `icon.svg` in the pipe's folder, so it works offline, takes the pipe's colour and travels with the pipe. B-aide never bundles all of lucide (decided 2026-12-09) |

A **mechanical pipe** is only those: its work is the mechanical rules attached to it, run in name order. Publish is one: its attached rules are the publish kinds (see [Where rules live](#where-rules-live)).

### An agent pipe adds

| Field | What it is | Default |
|---|---|---|
| Base prompt | Its job, in your words: what it does, what a good artifact is, when to throw a concern | Empty; the plumber drafts it with you |
| Built-in tools | Which of `Read`, `Grep`, `Glob`, `Edit`, `Write`, `Bash`, `WebFetch`, `WebSearch` | `Read`, `Grep`, `Glob` |
| Model, effort | As `agents.<agent>.model` and `.effort` today | Opus 5.5, medium |
| Turn limit | `{base, perNode, cap}`, nodes counted in its unit | `{40, 20, 150}` |

**What it doesn't hold, and why:**

- **The shared block and the verbs.** B-aide puts its own text first in every agent pipe's system text: nodes, IDs, the verbs (`offer_approval`, `throw_concern`), `breadcrumb`, `reply`, `suggest_change`. A pipe can't lose its way back to design, rules or you (the [built-in tier](#the-legislator-and-the-plumber)). Then your base prompt, then its agentic rules by name, as today.
- **B-aide's tools come from where the pipe sits.** A node pipe acts on a tree node (node pipes always come first, see [Which pipe can feed which](#which-pipe-can-feed-which)), so it gets the tree tools: `write_answer`, `create_child`, `update_child`, `delete_child`. Every other pipe gets none. Rule servers still come from the rules' `tools:`, as today.
- **No CLAUDE.md switch.** Every agent pipe loads it. Today scoping and the legislator leave it out to save tokens; a field to save tokens isn't worth having.
- **No first-message template of yours.** See below.

### No Offers field: every artifact is a commit

Decided 2026-12-07, your call. **Everything a pipe offers is a commit**, and **"solved" is no longer a state B-aide tracks.** An Answer is markdown in the node's file and Sections are child nodes in files, so Dialogue's approval is a commit like any other. A node's state is where it is in the pipeline: which pipes have current approvals on it, which is running, which waits on you.

- **What solved used to do, approvals already do.** Scope's wait was "every leaf solved"; it's now "every node approved by the pipe before Scope", which [the sub-tree wait](#sub-tree-defined) already says. A finished root is read the same way: Sign-off approved, and the last pipe after it.
- **Answer or Sections is structure, not state.** Whether a node has children is in its file and shows in the tree; it doesn't need a state of its own.
- **Which pipes get the tree tools** follows from where the pipe sits: node pipes (above).
- **No built-in check that a node has an Answer.** A pipe that approves a leaf with nothing in it hands Scope a node with no Answer, and Scope's prompt deals with it, or throws a concern back. That's the pipeline's design, not B-aide's guarantee.

In your pipeline: a node shows "Dialogue ✓" where it showed solved, and "Build ✓" where it showed built.

### Conversational is wording, not a field

Decided 2026-12-07. **Whether a pipe talks with you each turn is in its base prompt**, built from two mechanisms every agent pipe already has:

- **Asking you** is [a concern at its own run](#ask_user-is-a-concern-at-the-throwers-own-run): the run ends and waits for your answer, which resumes it. A Dialogue turn is exactly that: it replies, the run ends, your next message resumes it. So "talk with the user until you agree" in the prompt makes a Dialogue; "build the plan, ask only when stuck" makes a Build. Same machinery, different wording.
- **Starting manually takes an optional message.** Starts already says when a Dialogue begins (manually: on you); the only addition is that the Start control is a message box, so the press can carry words. Send it empty (Start Scope, as Plan build today) or with words (your first message in a Dialogue). No setting; nothing is spent until you send, as today.

What the field would have added is a guarantee that the pipe waits every turn. Nothing needs that: if a Dialogue prompt stops asking and offers too early, you decline the offer, as you already can.

### The first message is B-aide's, built from the artifact

One template for every agent pipe, assembled by code in this order:

1. **Where:** the worktree path, and the unit (a node, a sub-tree's nodes, or the artifact it's acting on).
2. **The tree:** the unit's nodes as one tree with Answers in full, status, dependencies inline, and files from earlier builds. Today's scoping case file, for every pipe.
3. **The incoming artifact:** the previous pipe's manifest, its commit range, and the files it changed (a plan file in full).
4. **On a redo or a resume:** your earlier artifact, and what changed upstream (Answer diffs, the plan's diff).
5. **Your message**, if you started it with one (see [Conversational is wording](#conversational-is-wording-not-a-field)); otherwise one line: "Do your job on this unit."

Your base prompt says what to do with all that. Against your pipeline:

| Pipe | Gets | Today |
|---|---|---|
| Dialogue | The node, its breadcrumb, its Dialogue so far, your message | ✓ same |
| Scope | The sub-tree as one tree; no incoming artifact (Dialogue's Answers are the tree) | ✓ same, minus the build-rule catalog: Build gets all its rules now |
| Build | The tree of the plan's nodes, and the plan file in full | One task's entry only; now the whole plan, as one session |
| Review | The tree, the plan, Build's commit range and changed files | ✓ the commit and base, as the review session gets today |

### Measuring a pipe

Settings > Agents becomes one card per pipe (plus the legislator and plumber), with each setting's evidence beside it, as it is per agent today. The evidence follows the pipe's ID, so renaming a pipe keeps its history.

## The plumber

Decided 2026-12-07, your direction: **you build the pipeline, the plumber builds pipes.** Putting six pipes in order and choosing three dropdowns each is easy for you and needs no agent. The hard part for an agent (a long view of every pipe, every route, every root) is the easy part for you at a glance. A pipe's insides are the opposite: a good base prompt, the right tools, a sensible turn limit, all written against the rules and the run logs. That's reading and writing, which the plumber does well and you'd rather not do by hand.

### Who edits what

| | You, in the Pipeline tab | The plumber, on a pipe's page, with you |
|---|---|---|
| Order of pipes | Drag | Reads it |
| Add a pipe to a pipeline | Pick an existing pipe for the row | |
| Take a pipe off a pipeline | ✓, the reference only | |
| Create or delete a pipe | On the Pipes tab (revised 2026-12-10): name it, choose agent or mechanical; delete warns naming the rules left unattached | |
| Applies to, Starts, Approves | Dropdowns on the pipe's row | Reads them |
| Base prompt, tools, model, effort, turn limit | You can edit the form too | ✓ |

The three settings sit with the order because they're sequencing: when a pipe starts and who approves it decide how the pipeline flows, not how the pipe works.

### The Pipeline tab

Revised 2026-12-10 (your calls; details in [chunk 10](../pipeline-build.md#10-the-pipeline-tab)): it's the Pipelines tab, after Rules and Pipes. A row references pipes that exist; it doesn't create or delete them. Sign-off drags like any pipe but can't be taken off. **A pipeline joins a project when an endeavor is created:** New endeavor lists your pipelines, the project's first, then those only on your machine, and picking one of the latter copies it into the project (with your library, chunk 12).

**Your pipeline as a row of pipes**, Sign-off fixed in its place, pipes before it and after it. Each pipe shows its three settings as dropdowns. **Save** on the row runs the [checks](#the-legislator-and-the-plumber) (point 4); a failing check refuses Save and names the pipe. Warnings don't refuse: a node's first pipe that starts automatically, rules a deletion leaves unattached.

**What happens if** (was `try_pipeline`): the same stubbed walk, now a view for you rather than a tool for an agent, since you're the one sequencing. Pick a case ("Build throws at Dialogue on one node") and code draws the table: each step, which pipe runs, on which nodes, which approvals go stale, where it waits for you. No model runs, no command runs. The routes: each pipe's approval, a concern from each pipe at each earlier pipe, your concern from Sign-off, the failed outcome of each pipe.

### A pipe's page

As a rule's page: the pipe's form ([What a pipe holds](#what-a-pipe-holds), minus the three settings) in two thirds, the plumber's conversation in the last third. **Both of you edit.** Opening it starts nothing; your first message does. **Save** checks the pipe (a base prompt, its tools and model exist) and replaces it in the live pipeline. Discard drops the draft. **One plumber per pipe**, as one legislator per rule; several pipes can be open at once.

**Its first message carries the pipeline, read-only:** what comes before the pipe and after it, each neighbour's settings and base prompt, so it writes for what the pipe receives and what it hands on, and knows where a concern from it can go.

### Its tools

| Tool | Does |
|---|---|
| `write_pipe` | Changes this pipe's fields and base prompt. Code checks them at once and returns every problem |
| `breadcrumb`, `reply` | As every agent (`reopen` no longer exists) |

Plus `Read`, `Grep`, `Glob`: the rules, the other pipes' prompts, the run logs of a case. No `Bash`, no rule tools (attaching a rule is the legislator's), no order tools. Opus 5.5, effort `high`, 40 turns.

### A pipe change reaches roots in flight

A payoff of the split. [Point 3](#the-legislator-and-the-plumber) snapshots a root's pipeline because a change could remove the pipe a root is sitting at. That's only true of sequencing. A change to a pipe's insides removes nothing, so it can reach roots in flight the way a rule change does:

- **The snapshot holds the sequence:** the pipes' IDs, names, kinds and three settings. Your order changes reach roots started after them, as before.
- **A pipe's insides are read fresh** at each fresh start of that pipe. A resumed session keeps the system text it started with, as with rules today.
- **Each run's log records the pipe version it ran with**, so the record of how a root was run isn't lost.

### The routes in

| Route | From | Goes to | Brings |
|---|---|---|---|
| Your message | A pipe's page | That pipe's plumber | Your request |
| **Pipe wrong** | A run's conversation (a concern at its own run), next to Change rule | The plumber on that run's pipe | The run's conversation, its failures, the pipe's settings |
| **Suggest a change** | Any agent pipe, `suggest_change(kind: pipe, ...)`; you Accept | The plumber on the pipe it names | The proposal and the run it came from |

**`suggest_change` replaces `suggest_rule`:** one tool on every agent pipe, `kind: rule | pipe`. Each suggestion sits in the run's log with Accept and Dismiss, as today.

**When the problem is the order** (a missing Review, say), the plumber says so in its reply, and you change the row. An agent can suggest a sequencing change in words; only you make one.

**Rule wrong, the legislator's side** (decided 2026-12-10, your calls): **Change <rule>** sits next to **Override <rule>** on an escalated card (Sign-off included). It opens the rule's page with the case: the failures, the run's latest conversation, and where its work is. The run keeps waiting. On Save, B-aide writes a turn into the run's conversation naming the commit with its diff, starts that rule's count again, and the agent carries on at once (Sign-off prepares again). On Cancel, a line goes into the run's conversation and it stays escalated. A `suggest_change(kind: rule)` is stored with the project and shown on the card with Accept and Dismiss; Accept opens the legislator on it with the proposal. A `kind: pipe` one is stored and shown, with Accept disabled until the plumber (chunk 11).

~~**Pipe wrong now helps the run that escalated:** after Save, a Retry or your reply resumes it, and its next fresh start uses the new pipe. A resumed session keeps its old system text, so the plumber's reply says whether to Retry fresh.~~ Revised 2026-12-10 (chunk 11, your call): **on Save the escalated run restarts fresh by itself**, its work kept, so the new prompt, tools and model apply; a resumed session would keep the old ones, and you pressed Pipe wrong because the pipe was wrong. Details of the plumber's page, Save, its first message and Delete pipe are in [chunk 11](../pipeline-build.md#11-a-pipes-page-and-the-plumber).

## Where rules live

Decided 2026-12-07; revised the same day: **rules are attached on the pipe's page** (your call), and mechanical rules are one kind.

```
b-aide/rules/
  ui/SKILL.md              agentic: a body
  typecheck/SKILL.md       mechanical: steps
  ui-check/SKILL.md        agentic
  old-lint/SKILL.md        mechanical, on no pipe  ← unattached
b-aide/pipes/
  build/pipe.md            rules: [ui, typecheck]
  review/pipe.md           rules: [ui-check]
  sign-off/pipe.md         rules: [typecheck]
```

- **One folder per rule, flat**, `b-aide/rules/<name>/`; yours the same in `~/.b-aide/rules/<name>/`. Names are unique across the project.
- **Two kinds, chosen when you create the rule:** **agentic** (a body the pipe's agent reads) or **mechanical** (steps code runs). The rule's page differs by kind, as it does today between a build rule and a review command, and the UI calls them agentic and mechanical. Nothing is stored as a kind: the file's shape (a body, or `steps:`) is the record, so there's no field to get out of step with the content.
- **A mechanical rule is a list of steps**, each `run` (something to execute) or `confirm` (a pause for you). Today's review command is a one-step mechanical rule and today's publish procedure a longer one: same kind, same word (decided 2026-12-07).
- **What a failing step does depends on the pipe, not the rule.** On an agent pipe, the failure goes back to its agent, as `submit` does today. On a mechanical pipe there's no agent, so it goes to you: Retry step, Skip step, Abort.
- **A `confirm` step pauses for you on any pipe** (decided 2026-12-09, your call). At an agent pipe's exit the offer waits at it for Continue or Abort; Abort fails that rule, and the failure goes back to the agent. You're asked on every offer that reaches it, even on a pipe approved automatically: that's what the rule's author wrote.
- **`paths:` is for mechanical rules only:** globs that say when a rule is worth running. `color-tokens` with `paths: ["src/**/*.tsx", "src/**/*.css"]` runs only when the pipe's change touches a matching file, so a change to the server never runs it. Agentic rules are all injected; with one Build session per plan there's no per-task choice for `paths:` to steer.
- **Attaching is on the pipe's page,** because rules inform the pipe: its page lists the rules it runs, each ticked from the Rules catalog and linking to its page. The project's pipe stores the names, `rules: [ui, typecheck]`. **Writing** a rule stays the legislator's, on the rule's page.
- **Your own rules attach from the same page, stored with you.** A project's pipe can't name your personal rules (teammates don't have them), so ticking one of yours records it in `~/.b-aide/`, keyed by project and pipe ID. The page shows both lists, "Project" and "Yours".
- **Unattached is worked out, not stored:** a rule no pipe lists. The Rules tab lists every rule, and under each the pipes it's on, with **Unattached** at the end.

### How the legislator changes a rule

Decided 2026-12-10 (your calls), and built in chunk 9 of [pipeline-build.md](../pipeline-build.md#9-the-legislator-for-real).

- **The Rules tab has a page per project, plus one called User** for your own rules, the same scope model throughout: `/rules/project/<name>` and `/rules/user`. Each lists the rules with the pipes they're on and **Unattached** last. A rule's page only *shows* the pipes that list it; attaching is on the pipe's page (chunk 11). Your own rules are written straight to `~/.b-aide/rules/` until chunk 12.
- **A conversation per open change to a rule;** a second request on the same rule joins it. It lives in program state and goes at Save or Cancel. What it starts from depends on the route in: your message, an escalation's case, or an accepted suggestion's proposal.
- **The legislator works in a worktree of its own per open change,** detached at `complete`'s tip, in `~/.b-aide/wt/<project>/rule-<id>`. The draft is the uncommitted files under `b-aide/rules/<name>/`. It takes `complete` in before each turn and at Save. If the rule's own folder changed on `complete` since the draft's base, Save is refused, the draft is kept, and the legislator is told to redo its change on the new version.
- **Save is one commit on `complete` per change,** built from `complete`'s tip at Save time plus the draft, and moved by compare-and-swap. Subject `Rule: add|change|delete|rename … <name>`; body the legislator's last reply; trailers `B-aide-Rule: <name>`, then `B-aide-Prompted-By:` when an escalation or suggestion started it, then the legislator's model as co-author, then B-aide's line. Authored by you. If the project folder has uncommitted changes to the same files, Save is refused, naming them.
- **No `try_rule`** (your call): a mechanical rule may do things outside B-aide, such as publishing, so nothing runs it on trial. Writing a rule only checks it statically: the shell syntax of each `run` step (`sh -n`), that each `$B_AIDE_…` variable exists, and (a warning) that the commands it calls exist on this machine. A rule is tried by the next real run of a pipe that lists it.
- **Rules stay on `complete`,** not on the endeavor branch until sign-off (asked 2026-12-10, kept): as [Changes that arrive by `git pull`](#left-before-its-fully-designed) decided, the rules that govern a change are the trunk's current ones, as CODEOWNERS is read from the base branch, and chunk 8's guard keeps an endeavor from carrying its own.
- **Runs in flight:** an exit that's midway finishes with the steps it started with, and the next offer runs the rule as saved. An agentic rule is read at each fresh start. Nothing restarts, except the escalated run below.

### Publish kinds become pipelines

Decided 2026-12-07. With every mechanical rule on a pipe running, two publish rules on Publish (`feature`, `hotfix`) would both run. Today a root names one kind; the general form of that is **a root names its pipeline.**

- **A project can have several pipelines**, sharing its pipes and rules: your pipeline, and Hotfix (Dialogue → Build → Sign-off → Publish to prod, no Scope, no Review). Each Publish-like pipe is its own pipe (`publish`, `publish-prod`) with its own steps attached.
- **Creating a root, you pick a pipeline**, where today you pick a publish kind. It's `pipeline:` in the root's frontmatter, and the endeavor branch's copy of that pipeline is its snapshot.
- **One pipeline is the default**, preselected.
- **What it removes:** the "only the root's kind runs" special case. Every rule attached to a pipe runs, always.
- **A root's pipeline is fixed for its life** (decided 2026-12-07, your call). No switching: a root that needs a different pipeline is a new root.

## Where a node is

Decided 2026-12-07. **Every state is a pipe state** (see [No Offers field](#no-offers-field-every-artifact-is-a-commit)). Today's fixed list (open, discussing, solved, reopened, built, stale) goes; whether a node has children shows in the tree itself.

**A node shows its pipeline.** A strip of small segments, one per pipe, on the node's card:

| Segment | Means |
|---|---|
| Filled | Approved, and current |
| Pulsing | A run is going on it |
| Ringed | Waiting on you: Start, Accept, or a run's question |
| Hatched | Stale: approved once, older than an earlier pipe's approval |
| Paused | A run waiting on a concern it threw (Build paused on Refund emails' Dialogue) |
| Failed | A run that failed: turn limit, crash; Retry waits on you |
| Empty | Not reached |

With the strip, the text beside it names only the one thing that matters: the furthest current approval ("Build ✓") or what's waiting ("Scope: your Accept"). Today's **solved** is "Dialogue ✓", **discussing** is Dialogue pulsing or ringed, **built** is "Build ✓", **stale** is any hatched segment. A root adds **signed off** and **shipped**, which are Sign-off's approval and the last pipe after it.

**When it's built, review it with fresh eyes** (your request, 2026-12-07). You'll likely have forgotten this conversation by then. Once the strip exists, look at it cold; if it isn't intuitive, come back to this section and redesign rather than explain it.

**Where your Start rings** (decided 2026-12-08, confirming chunk 2's readings): a manual sub-tree pipe's Start is asked only at the topmost node where it can start, not again at each node inside it (you can still press it lower down to start on just that part); and a manual pipe's Start rings over a stale approval, with the segment still hatched underneath.

**Your buttons are generic words with the pipe's name:** **Start Scope** where today's says Plan build, **Accept Scope** where today's says Build plan. No field per pipe for button labels.

### Work on a consolidated unit

**Where it lives:** a consolidation's artifact is filed with the node it was started on, the top of the sub-tree. Scope pressed on Refunds writes its plan next to Refunds' file, as `<id>.build.md` is today. The pipes acting on that plan (Build, Review) are runs of the plan, so the plan's page holds their rows: Stop, Retry, logs, suggestions, as task rows sit in the build plan today.

**No page of its own** (decided 2026-12-09, your call): the plan's page is its top node's card, which shows the unit's runs as it shows any run, and the artifact file rendered. A covered node links there. The unit works in a worktree of its own, whose approvals land on the endeavor branch as squashed commits after the tip is merged in; see chunk 6 of [the build plan](../pipeline-build.md).

**What each node in it shows:** its own strip, from its own approvals. Build's approval is a commit whose trailers name every node it covers, so Refund API, Ledger entries, Refund emails and Refund dialog each go "Build ✓" when it lands. While Build runs, each of those four shows Build pulsing, and pressing the segment opens the plan's page, where the run is.

### The root's pill

Decided 2026-12-07. The pill on a root's card says, in a word or two, where the whole tree is. A tree can be in several pipes at once, so it needs a rule for which to name. **Proposed: what waits on you wins; otherwise the earliest pipe with work going.**

Example, the Stripe backend update root:

| Child | Its state |
|---|---|
| Webhook router | Review ✓ |
| Refunds | Build running on its plan |
| Disputes | Dialogue: waiting on your reply |

- **The pill reads "Disputes: your reply".** Something waits on you, and that's what you'd open the tree for.
- **You reply; Disputes' Dialogue is running.** Nothing waits on you; the earliest pipe with work going is Dialogue, so the pill reads **"Dialogue"**: the tree's furthest-behind point, which is what decides when it can reach Sign-off.
- **Disputes approved, waiting for Start Scope.** Waiting on you again: **"Disputes: Start Scope"**; with two things waiting, **"2 waiting on you"**.
- **Everything at Review ✓.** Sign-off starts by itself: **"Sign-off"**, then **"Stripe backend update: your Accept"**, then **"Publish"**, then **"Shipped"**.

**One thing waiting is always named by its node** (decided 2026-12-08, your call: the simplest rule, no special case): the top node of the unit it's on, a root-wide pipe's included, so Sign-off waiting reads with the root's title.

Why the earliest pipe rather than the latest: a tree is only as far along as its slowest node, and the latest pipe would tell you a root is "in Review" while half of it is still being designed.

### Showing a concern

Decided 2026-12-07. Not a question: a gap. When a pipe throws a concern, two places change, and today's design shows only one. Build throws at Dialogue on Refund emails:

- **The thrower's nodes** (all four in the plan) show Build **paused**, labelled "Build: paused on Refund emails". Pressing it goes to Refund emails.
- **The target node**, Refund emails, shows Dialogue ringed or pulsing as usual, **plus a mark: "Holding up Build"**, which goes to the plan's page. So the node you're about to discuss tells you why it matters now.
- **The root's pill** follows its rule: Refund emails' Dialogue waiting on you wins.

Once the target approves, the mark goes, the pipes in between redo, and Build's segment pulses again.

## Migrating today's chain

**Parked 2026-12-07, your call:** no upgrade translator for now. Build the whole program first; then, in a session of its own, design the pipeline with you from the hard-coded chain's git history. What follows is a draft kept for reference.

Proposed 2026-12-07; revised the same day to match what was decided after it, and again after your review: **the upgrade is a one-time translator, not a set of types.** Today's chain *is* hard-coded, and today's rules *are* typed by folder. The upgrade reads that once and writes ordinary pipes, an ordinary pipeline and ordinary attachments that do what the project does today. After it, B-aide knows no pipe by name: "Review" or "Publish" is a pipe like any other, which you can rename, change, delete or never have. Every name and mapping below is only what the translator writes.

### What the upgrade commit writes

One commit on `complete`, made the way a rule change is, then cherry-picked onto every endeavor branch:

- **One ordinary pipe per agent today's chain runs**, in `b-aide/pipes/<id>/`. Its base prompt is that agent's prompt today (`server/prompts/<agent>.md`, less what the shared block now says), and its model, effort and turn limit are your `agents.<agent>.*` settings, which then leave `~/.b-aide/config.json`.
- **The translator writes only what the project uses today.** Today's chain runs a review session only when an agent review rule is selected, so a project without agent review rules gets no pipe for it. A project without publish rules gets nothing after Sign-off: its roots are shipped once signed off, as today.
- **Pipelines:** today a root picks a publish kind; after the upgrade it picks a pipeline. So the translator writes one pipeline per publish kind the project has, each with a pipe after Sign-off running that kind's steps, so that existing roots keep shipping the way they do. A project with no publish rules gets one pipeline.
- **Rules, flattened and attached:** `rules/<type>/<name>/` becomes `rules/<name>/`, and each is attached to the pipe that today's folder sends it to: a rule in `dialogue/` to the pipe made from the Dialogue session, a `build/` rule to the pipe made from the build session, and so on. That's reading today's folders once; no type survives it. A name used in two folders gets the folder as a suffix (`ui-build`, `ui-review`).
- **Today's review commands** run at `submit`, at merge and at sign-off. The translator attaches each to the pipe made from the build session, and to Sign-off (see [Sign-off's rules](#sign-offs-rules)).

### What's read, not rewritten

- **Approvals from history.** An Answer counts as Dialogue's approval; a committed plan as Scope's; a build commit's `B-aide-Node:` trailer as Build's, and Review's when the project has a Review pipe. No file is changed for it.
- **A root's `publish: <rule>`** reads as `pipeline: <that rule's pipeline>`. Shipped roots are read-only, so nothing is rewritten in them either.
- **Snapshots:** the cherry-pick puts the pipeline file on every endeavor branch, which makes it that root's snapshot from then on, as for any new root.

### What's yours

- **Your personal rules** flatten the same way in `~/.b-aide/rules/`, and what they attached to by type is recorded in `~/.b-aide/` for each project's matching pipes, so a personal Dialogue style keeps applying to Dialogue.
- **Your library** is seeded with the default pipeline and its pipes, copied from the first project upgraded. A new project's scaffolding copies its pipeline in from your library. (Revised 2026-12-08: B-aide ships no built-in default pipeline; pipelines and pipes are yours, built in the app.)

### What waits

**Build tasks in flight.** A plan whose tasks are still running is the one case that doesn't map, since tasks are gone. **The upgrade waits until no task session is running**, and names the roots to finish or stop first. After it, tasks already merged count as built, and the rest of the plan builds as one Build session on the nodes not yet built. Everything else maps as it stands: a plan awaiting your Build plan is Scope waiting for your Accept, a Dialogue in progress is Dialogue running or waiting on you, a root at sign-off is Sign-off waiting on you.

### Against your pipeline

Take rules.md's example layout: `ui-design` (in `dialogue/`), `ui-reuse` (`scoping/`), `ui` (`build/`), `color-tokens`, `typecheck` and `ui-check` (`review/`; the last is agentic), and `feature` (`publish/`). The translator writes six pipes, named after today's steps only because that's what they were: Dialogue `[ui-design]`, Scope `[ui-reuse]`, Build `[ui, color-tokens, typecheck]`, Review `[ui-check]`, Sign-off `[color-tokens, typecheck]`, Publish `[feature]`. From then on they're yours to change like any pipe.

## Where things are stored: project, yours, this machine

Worked 2026-12-07, at your request, to settle cross-repo against local as one rule rather than case by case.

### As the design stands

| Thing | Project (in the repo, shared) | Yours (`~/.b-aide/`, every project) | This machine (program state) | Reaches another machine by |
|---|---|---|---|---|
| Rules | `b-aide/rules/<name>/`; changed through `complete` and read from its tip (revised 2026-12-07, see B under [Open](#left-before-its-fully-designed)) | `~/.b-aide/rules/<name>/`, a local git repo with no remote | | git (project); nothing (yours) |
| A pipe's `rules:` list | In the pipe's file | Your attachments, in `~/.b-aide/`, keyed by project and pipe ID | | git (project); nothing (yours) |
| Live pipeline: order and the three settings | | | ✓ per project | Nothing |
| Pipe insides: base prompt, tools, model, effort, turn limit | | | ✓ per project, read fresh at each start | Nothing |
| A root's snapshot (its sequence) | Next to the root on its endeavor branch, then `complete` | | | git |
| Sign-off, the shared block, the tree tools | B-aide's code | | | Installing B-aide |
| Legislator, plumber: model, effort, turns | | `~/.b-aide/config.json` | | Nothing |
| Tuning: `escalateAfter`, `warmMinutes`, `smallTokens` | | `~/.b-aide/config.json` | | Nothing |
| Setup command | `b-aide/settings.json`, only when edited | | | git |
| Publish kind of a root | The root's frontmatter | | | git |
| MCP servers rules name | `.mcp.json` | `~/.claude.json`, user scope | | git (project); nothing (yours) |
| Runs, usage logs, conversations, plumber drafts | | | `~/.b-aide/runs/`, `usage.jsonl`, state | Nothing |

### Where it doesn't hold together

1. **Project rules are attached to machine-local pipes.** `review`'s `rules: [ui-check]` exists only in one machine's program state. A teammate, or you on a laptop, gets the rule unattached.
2. **A snapshot in git names pipes whose insides aren't in git.** Since pipe insides are read fresh (see [The plumber](#a-pipe-change-reaches-roots-in-flight)), a root opened on another machine has a sequence and nothing to run.
3. **Model, effort and turn limit changed sides without saying so.** They were B-aide's, one set for every project, because they're what your account pays (language.md, 2026-11-19). On a pipe they became per project.
4. **Your rules can't follow you**: a local repo with no remote.

### A paradigm: three homes, by what a thing is

Decided 2026-12-07.

| Home | Holds | Shared by | Changes by |
|---|---|---|---|
| **The repo** | What the project does: rules, the pipeline, its pipes | Everyone on the project, every machine | A commit on `complete`; rules and pipe insides are read from its tip, the pipeline's order from each endeavor branch |
| **`~/.b-aide/`** | What you prefer: personal rules, your account's tuning | You, on every project | Its own git repo, which may have a remote of yours |
| **Program state** | What happened here: runs, usage, conversations, drafts, worktrees | This machine | Never synced; rebuilt or lost harmlessly |

What follows from it:

- **The pipeline and its pipes move into the repo**, e.g. `b-aide/pipeline.md` (the order and three settings) and `b-aide/pipes/<id>/` (each pipe's prompt and fields). Conflicts 1 and 2 go away: rules, pipes and roots all travel together.
- **The snapshot becomes git, not a mechanism.** Each endeavor branch keeps the pipeline order file it started with, and that copy *is* the snapshot. Pipe insides and rules are read from `complete`'s tip, so they reach roots in flight with no copying (revised 2026-12-07, see B under [Open](#left-before-its-fully-designed)).
- **Save on the Pipeline tab and on a pipe's page commits**, the way the legislator's Save does. The plumber's draft stays program state until then.
- **`~/.b-aide/` gets a remote of your choosing**, optional, so your rules and tuning follow you. Same mechanism as the project: git.
- **No personal pipelines or pipes.** How you like to work is a personal rule attached to a pipe ID, as style is today. A personal rule naming a pipe the project doesn't have is unattached there, which is fine.

**Model, effort and turn limit travel with the pipe** (decided 2026-12-07, your call): in the pipe's files, the same for everyone who runs it. One place to look beats keeping what your account pays apart. This reverses language.md's 2026-11-19 "B-aide's settings, not the project's" for these three; the coming-back thresholds and `escalateAfter` stay yours.

### Pipes and pipelines are reusable: copy, not link

Decided 2026-12-07. Your reading: a repo holds the endeavors and the pipeline, pipes and rules configured for them; you keep, locally, your own rules and your own pipes and pipelines to reuse. So a pipe can exist twice: in your library and in a project. The question is what happens when one copy changes.

**The case:** you added your Review pipe to the project. A teammate edits the project's Review prompt and pushes. You pull.

- **The project's copy updates, with the pull.** It's a file in the repo, and the project's copy is what runs, on every machine. Anything else would have two people running the same project with different pipes, which is the problem the three homes were meant to remove.
- **Your library copy doesn't change.** It's yours, and a teammate's edit to one project shouldn't reach your other projects behind your back.
- **Moving a change between the two is a press, with a diff:** **Save to my library** (project → library) and **Update from library** (library → project, which is a commit like any Save). Each shows what changed on both sides since the copy was made.
- **A copy remembers where it came from:** the library pipe and the version it was copied at. That's what lets both buttons show "changed since" and flag "your library has a newer Review". It's metadata, not a setting.

**Why copy, not link:** a link (the project points at your library pipe) runs whatever your library holds today, which a teammate doesn't have. Layering (your pipe overrides the project's by name, as personal rules shadow project rules) has the same problem: your run and theirs differ silently. Personal rules can layer because they only add guidance; a pipe decides how the work flows, so it has to be one thing per project.

**A pipeline in the library** is its order and three settings, plus copies of its pipes. Adding it to a project copies all of them; an ID the project already uses asks you to rename or replace.

**In your pipeline:** your library holds Dialogue, Scope, Build, Review, Publish and the pipeline that orders them. A new project starts by copying the pipeline in. A teammate's change to that project's Build reaches you on pull; whether it goes into your library is your press.

~~**Still to work out:** changes that arrive by `git pull`.~~ Settled 2026-12-07: rules and pipe insides are read from `complete`'s tip, so a pull is enough (B under [Open](#left-before-its-fully-designed)).

## Open

Closed 2026-12-03: checks inside `submit` (they move to every pipe's exit, see 2 above); where the snapshot lives (3 above). What's left below are questions for connector consolidation, apart from the last.

- ~~**Is Dialogue fixed as the first pipe?**~~ No, decided 2026-12-07. Proposed 2026-12-04: no, see [Dialogue isn't fixed](#dialogue-isnt-fixed-the-tree-is). The earlier reasoning: no. The tree (endeavors and their states) is the fixed core, and Dialogue is a pipe like any other, distinguished only by being **conversational** (it waits on you each turn), a property any agent pipe could have. A pipeline could then open with an agent or commands (gather context, apply boilerplate) before you're asked anything. What that needs: Answer and Split become outputs any pipe can produce, not Dialogue's alone; and the pipeline says whether a node's first pipe starts on its own, since today nothing is spent until you write, and a Split that auto-starts every child spends on each one. Today's pipeline is then: entry is a conversational pipe that waits for you.
- ~~Is "you" a pipe (a gate node) or a property of a connector ("fires on your press")?~~ Proposed: a property. See [You're a property](#youre-a-property-not-a-pipe).
- ~~Fix tasks: one pipe or two?~~ One: build, entered by a concern from sign-off (see Consolidation). It brings its own input; see [Resuming](#against-your-pipeline).
- ~~Integration (advancing the endeavor branch once checks pass) happens inside `submit` today. Is it part of every pipe's exit, as checks now are, or a connector of its own?~~ Proposed: part of every approval, with merging into `complete` as one built-in move. See [Integration](#integration-is-part-of-every-approval).
- ~~Not for consolidation: what happens to a pipe's rules when the plumber renames or deletes the pipe.~~ Decided: stable IDs, so a rename is free; deleting a pipe deletes no rules, only its `rules:` list; a rule no pipe lists is unattached. See [A pipe's rules](#a-pipes-rules-when-its-renamed-or-deleted).

### Proposed 2026-12-07

All settled the same day.

1. ~~[A redo starts automatically](#resuming-after-a-concern)~~ Decided 2026-12-07.
2. ~~No agent pipe after the merge~~ Rejected 2026-12-07: any pipe may follow the merge; its approval lands on `complete`, its concerns can only ask you.
3. ~~What a pipe holds~~ Decided 2026-12-07, with no Offers field and Conversational as wording.
4. ~~[The plumber](#the-plumber)~~ Decided 2026-12-07: you order the pipes and set the three settings; the plumber builds one pipe's insides with you; What happens if is a view; a pipe's insides reach roots in flight, the sequence doesn't.
5. ~~[Where rules live](#where-rules-live)~~ Decided 2026-12-07: attached on the pipe's page; two kinds, agentic and mechanical; `paths:` on mechanical only; your rules stored with you; publish kinds become pipelines, fixed per root.
6. ~~[Where a node is](#where-a-node-is)~~ Decided 2026-12-07. When built: review the strip cold, redesign if unintuitive.
7. ~~[Migrating](#migrating-todays-chain)~~ Parked 2026-12-07: build the program first, then design the pipeline from the hard-coded chain's git history in a session of its own.
8. ~~[Three homes](#a-paradigm-three-homes-by-what-a-thing-is): repo for what the project does (pipeline and pipes included), `~/.b-aide/` for what you prefer, program state for what happened here. Model, effort and turn limit travel with the pipe (decided). [Copy, not link](#pipes-and-pipelines-are-reusable-copy-not-link) between your library and a project.~~ Decided 2026-12-07.

### Sign-off's rules

Decided 2026-12-07, your question: why not let Sign-off take any rule, like every other pipe? **It can.** This settles the conflict raised the same day (git only, or rules too): Sign-off keeps rules, of both kinds.

**What Sign-off does, in order:**

1. **Merges `complete` in** and checks the rules match, as decided.
2. **Runs its mechanical rules** on the merged result, in the clean worktree. What they change is committed with the merge.
3. **Runs its agent, if it has agentic rules.** Sign-off's agent has a fixed base prompt of B-aide's: read the merged result against these rules, then offer approval or throw a concern at the pipe that should fix it. It runs after the mechanical rules, so it sees the final files. It doesn't edit: a fix goes back through a concern, as fix tasks do today. With no agentic rules attached, no agent starts.
4. **Generates the report** and waits for your Accept.
5. **On Accept, merges into `complete`.**

**Why this stays consistent:** every pipe takes both kinds, and agentic rules always guide the pipe's agent. Sign-off simply has an agent only when it has agentic rules to guide it, and that agent's job is the one thing Sign-off is for: judging the merged result while a fix can still go back. Its base prompt is fixed, like the rest of Sign-off; its model, effort and turn limit are fields on its page, like any pipe's, since they're cost, not judgment.

**What it gives your pipeline:** a whole-endeavor agent review no longer needs a pipe of its own at root. Attach the review rules to Sign-off and it sees the endeavor merged with everything else in `complete`, which a Review pipe before Sign-off can't.

### Left before it's fully designed

Found 2026-12-07 on a last pass. All four decided the same day.

**A. Declining an offer from a pipe with no agent** (was parked: declining Sign-off). Decided. Declining an agent pipe sends it your words. A pipe with no agent to read them (Sign-off without agentic rules, a mechanical pipe) has nowhere to send them, so **declining it is a concern you throw: you pick the target, an earlier pipe and optionally nodes, and your words are its input.** Pick Build and it's today's Request fix; pick the design pipe on a node and it's today's opening a Dialogue from the tree. One control, generic, no list of special buttons. After the merge there's no earlier pipe, so declining there is only Abort or Retry, as today.

**B. Changes that arrive by `git pull`.** The situation: you and Sam share the repo. Your root, Stripe backend update, is mid-Build on your machine. On Sam's machine, Sam changes `typecheck` with the legislator; Save commits it onto Sam's `complete`, and Sam pushes. You pull, so your `complete` has it. Your endeavor branch doesn't: your B-aide didn't make that commit, so it never cherry-picked it, and your Build keeps checking against the old `typecheck` until Sign-off merges `complete` in. Work in progress elsewhere (Sam's own endeavor branches) never reaches your `complete`, so it isn't part of this.

~~Proposed: B-aide propagates any new commit on `complete` that touches `b-aide/rules/` or `b-aide/pipes/`, whoever made it.~~ Replaced 2026-12-07, after your question about precedent.

**The precedent: policy comes from the target branch, not from the change.** VS Code never meets this problem: it has one working copy, so a pulled `.vscode/settings.json` is simply the file on disk. B-aide has a worktree per endeavor, which makes it a code host, not an editor, and code hosts settled this: GitHub reads a pull request's CODEOWNERS and branch protection from the *base* branch, not the PR's own copy, so the rules that govern a change are always the trunk's current ones and a branch can't carry stale or self-serving ones.

**Decided 2026-12-07, live: rules and pipe insides are read from `complete`'s tip, never from the endeavor branch.**

- **A pull is all it takes.** Sam's `typecheck` is on your `complete` the moment you pull, so your Build's next check uses it. No propagation, from anyone's Save.
- **The cherry-pick broadcast goes.** Today's Propagate move (language.md), and every "cherry-picked onto every endeavor branch" in this doc, become unnecessary: a Save lands on `complete` and is live.
- **Sign-off's "check the rules match"** has nothing left to check: there's one copy.
- **What stays on the endeavor branch is the pipeline's order file**, its snapshot, as decided. Order from the branch; rules and pipe insides from `complete`.
- **When it's read:** a mechanical rule at each run of it; an agentic rule and a pipe's base prompt at each fresh start. A resumed session keeps the system text it started with, as decided.
- **`complete` is your local branch.** "On `complete`" means saved, not pushed: the legislator's Save writes to your machine's `complete`, and every pipe of every endeavor you have running uses it from then on. Pushing is how teammates get it.
- **The cost:** an endeavor branch can't carry its own private version of a rule. Rules already change only through the legislator's Save onto `complete`, so nothing that works today breaks.

**C. Counting toward escalation, now that tasks are gone.** Decided. Today a rule's failures count per rule, per task. **Per rule, per pipe, per unit** (one Build on the Refunds plan counts separately from another plan). Two loops count:

- **A mechanical rule failing at an agent pipe's exit**, handed back to its agent: as today.
- **A concern thrown at the same pipe on the same unit by the same thrower** (Review throwing at Build again and again) counts as one failure for the thrower against the target. It's what limits the Review → Build loop.

At `escalateAfter` (your setting in `~/.b-aide/config.json`, 3 by default), code throws a concern at the target's own run: the run asks you, with guidance, override, Change rule and Pipe wrong as your answers. Fix concerns from Sign-off share one count per rule across the endeavor, as fix tasks do today.

**D. Two sections still marked Proposed from earlier days**, confirmed 2026-12-07: [You're a property, not a pipe](#youre-a-property-not-a-pipe) (no "You" block; Starts, Approves, asking and declining are where you come in), and the Open list's "Is Dialogue fixed" (answered by [Dialogue isn't fixed](#dialogue-isnt-fixed-the-tree-is), decided 2026-12-07). Both have been assumed in every decision since.

### Follow-ups outside this doc

- ~~**Carry the decisions into agents.md, language.md and rules.md**~~ Done 2026-12-14 (chunk 13): each was rewritten as the current design.

### Parked

- ~~**Updating a root in flight with a sequencing change.**~~ Not built (decided 2026-12-07): a root keeps the pipeline order it started with, and a pipe's insides already reach it (see [The plumber](#a-pipe-change-reaches-roots-in-flight)).
- **Running one pipe for real from the plumber**, on a real unit in a scratch worktree, to try a prompt (as `try_rule` ran a command on the prompting commit; `try_rule` is gone since 2026-12-10).
- ~~**Sharing pipelines across machines.**~~ Settled 2026-12-07 by [three homes](#a-paradigm-three-homes-by-what-a-thing-is): pipelines and pipes live in the repo.
- ~~**Declining Sign-off's offer**~~ Proposed below, [Left before it's fully designed](#left-before-its-fully-designed).
