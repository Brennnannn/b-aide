# B-aide planning language

How B-aide stores a design: a tree of markdown files in the project's repo, with git as the record underneath. Rewritten 2026-12-14, after the pipeline was built (chunks 1–13 of [pipeline-build.md](pipeline-build.md)), so it reads as the design as it stands. The design record and its reasons are in [conceptual/pipeline.md](conceptual/pipeline.md); the formats engineering fixed are in [pipeline-build.md](pipeline-build.md#formats-this-plan-fixes). How agents are run is [agents.md](agents.md); rules are [rules.md](rules.md). The old fixed chain (Dialogue, scoping, build, review, publish as built-in steps) is in git history before commit `b992cc3`'s parents.

## Scope: programming first, room for more

Decided 2026-11-27. **B-aide is built for programming projects first**: an MVP for its author's own use. Worktrees get a setup command, env files and a port, and mechanical rules run the project's tools.

**The design stays open to projects that aren't code**, such as scoping a band's tour town by town. The tree, pipes, rules and git carry over unchanged. What's programming-shaped lives in your pipes and rules (a Build pipe with `Bash`, a rule that runs `tsc`), the setup command, `$PORT` and env files, not in the mechanism. **When designing anything new,** keep what's specific to programming in rules, defaults and wording, and say so where it's decided.

**The chain is yours** (2026-12-07; was a fixed chain with "maybe a user-defined one later"). B-aide ships no pipeline, pipes or rules. You build pipelines from pipes in the app, and each root runs the one you pick.

## Concepts

There is one kind of node, the **endeavor**: a title and an explanation. The first sentence of the explanation is its summary (keep it under ~25 words); it's copied into the parent wherever the endeavor is listed.

Every endeavor has one response, or none yet:

- **An Answer**: a leaf; the decided result, written to be built from.
- **Sections**: child endeavors, each of which gets its own response.

**Whether a node has children is structure, not state**: it's in the file and shows in the tree. A node's state is where it is in its root's pipeline, worked out from git and B-aide's run records, never stored (see [Pipes and pipelines](#pipes-and-pipelines)).

**How a root ends.** A root is done when every pipe in its snapshot has approved it: Sign-off (the merge into `complete`), then any pipes after it, such as a Publish. It's then read-only, read from `complete`. **It's never reopened:** a change after sign-off is a new root. **Nothing is deleted or archived:** every root stays where you put it.

### Pipes and pipelines

The words the pipeline brought (design in [pipeline.md](conceptual/pipeline.md#terms)):

- **Pipe:** one step of work. An **agent pipe** runs an agent with your base prompt, tools, model and turn limit; a **mechanical pipe** runs the mechanical rules attached to it. Pipes live in `b-aide/pipes/<id>/pipe.md`; the ID is the folder name and never changes. Each may have a colour and an icon.
- **Pipeline:** an ordered list of pipes, each with three settings: **Applies to** (`node`, `artifact`, `sub-tree`, `root`), **Starts** (`manually`, `automatically`) and **Approves** (`you`, `automatically`). It lives in `b-aide/pipelines/<id>.md`. A project can have several; one is the default. **Sign-off** is built in and appears exactly once in each.
- **Snapshot:** a root names its pipeline in its frontmatter (`pipeline: <id>`), and the copy of that pipeline's file on the root's endeavor branch is what the root runs, to the end. After sign-off it's read from the sign-off commit's second parent. A pipe's insides (prompt, tools, model, rules) are read fresh from `complete` at each fresh start, so they reach roots in flight; the order doesn't.
- **Unit:** what a run acts on. A node pipe's unit is one node (its ID). A sub-tree or root pipe **consolidates**: its unit is `<top node id>@<pipe id>`, covering a batch of nodes, and an artifact pipe after it runs on the same unit.
- **Artifact:** the file holding a unit's work: a node's own file for a node unit, `<top>.<pipe>.md` beside the top node's file for a consolidated one. Rules see it as `$B_AIDE_ARTIFACT`. B-aide fixes no artifact format; a pipe's prompt says what to write, and a mechanical rule can check it.
- **Approval:** a commit with trailers naming the pipe, the unit and every node it covers. It's **current** when it comes after that node's latest approval by every earlier pipe in the snapshot, and **stale** otherwise. An approval whose content is unchanged makes no commit, so it makes nothing stale.
- **Concern:** a pipe pauses its run and sends work back to an earlier pipe, on some nodes or bringing its own input. The target runs again; the pipes in between **redo** as patches, starting by themselves; then the thrower **resumes** with the diffs. A concern at a pipe's own run (`self`) asks you.
- **Your library:** `~/.b-aide/` as a git repo with an optional remote, holding your own rules, pipes and pipelines to copy into projects (see [Where files live](#where-files-live)).
- **The legislator** writes rules with you; **the plumber** writes pipes with you. Both are fixed agents outside every pipeline: what edits configuration is never configuration.

A node shows its state as its step and next action ("Check | Reply") in four colours: red when the action is yours, yellow while it goes on without you, green complete, grey not reached.

### Folders

Decided 2026-12-03. A project's sidebar is **folders you make, and root endeavors in them**, arranged as you like: folders nest, and anything moves by dragging.

- **A layout file, not file moves.** The arrangement lives in `layout.json`: a flat list in display order of every folder (its ID and name) and every root (its ID), each naming its parent folder. Moving something rewrites only this file.
- **Its own branch.** `layout.json` is committed to `b-aide/_layout`, which holds nothing else and is never merged. Code commits a move there without checking it out. It's never on `complete`, so arranging folders never goes out with a Sign-off.
- **New things go into the selected folder** (the one last clicked; clicking it again deselects it), or the top level. **+ Folder** adds "New folder" with its name ready to edit; double-click a folder to rename it. **+ Endeavor** opens a [new root](#a-new-root).
- **Deleting:** a folder or a draft shows an X on hover and asks first. A deleted folder's contents move up to its parent. A root can't be deleted, only moved.
- A root missing from `layout.json` shows at the top level.

### A new root

Decided 2026-12-03; the picker became a pipeline picker 2026-12-10. **+ Endeavor** opens a draft: **Title** and **Pipeline** side by side (the default preselected; one with Save-check errors can't be picked; your library's pipelines are listed too, copied into the project when you send), then the message box. There's no explanation field: **your first message is the explanation**, and sending it creates the root and starts its pipeline's first pipe with your message. The slug comes from the title (lowercase letters, digits and dashes, unique among the project's roots, never renamed, since every file name starts with it). A draft lives only in B-aide's state on that machine, listed as "Untitled" (or its title) where it was made.

**B-aide's runtime state** (which run is going, what waits on you, drafts, open rule and pipe changes, suggestions, session records) is one `state.json` per project, in `~/.b-aide/projects/<project key>/`, written whole and atomically. It survives a restart and can be read or fixed by hand.

## Where files live

```
<project>/
  b-aide/
    README.md                 what the folder is (scaffolded)
    settings.json             only an edited setup command
    endeavors/
      checkout/
        checkout.md
        checkout.4f1a2.md
        checkout.4f1a2.scope.md        a consolidation's artifact
        checkout.dialogue.dialogue.md  a run's conversation, until its approval
    pipelines/default.md
    pipes/build/pipe.md
    pipes/build/icon.svg
    rules/typecheck/SKILL.md           see rules.md
```

- **In the project repo**, under a plain (not hidden) `b-aide/` folder. The design is versioned with the code, and agents' searches find it (hidden folders are skipped by ripgrep and most editors).
- **One flat folder per root endeavor.** One listing shows the whole endeavor, sorting by name keeps each sub-tree together, and paths stay under Windows' 260-character limit.
- **Rules, pipes and pipelines are read from `complete`'s tip**, never from an endeavor branch. An endeavor whose own diff touches them fails Sign-off's preparation: they change only through the legislator, the plumber and the Pipelines tab, each a commit on `complete`.

**`~/.b-aide/`, on your machine** (move it with `B_AIDE_HOME`):

| What | Where | In your library's git |
|---|---|---|
| Your rules, pipes and pipelines | `rules/`, `pipes/`, `pipelines/` | Yes |
| Your rules ticked on a project's pipes | `attachments.json`, keyed by the project repo's first commit, so every clone shares them | Yes |
| B-aide's settings | `config.json` | No: your tuning stays on this machine |
| Each project's state, step outputs | `projects/<project key>/` | No |
| Worktrees | `wt/<project key>/<id>` | No |
| Run folders and logs | `runs/<session id>/`, `usage.jsonl`, `rate-limit.json` | No |

## IDs

- A node's ID is its parent's ID plus a segment of 5 random lowercase hex characters: `checkout.4f1a2.b7d05`.
- **Segments are random, not sequential**, so two runs on separate branches can each add a child to the same node without coordinating. A segment only has to be unique among its siblings; the validator rejects a duplicate.
- **Segments are stable IDs, not positions.** Sibling order lives in the parent's Sections list, so reordering never renames a file.
- The root segment (`checkout`) is a slug chosen at creation and never renamed.
- An ID addresses a node whether it's inline or in its own file: the resolver looks for `<id>.md` first, then a heading tagged `{#<id>}` in the nearest ancestor's file.
- **Unit IDs** are a node's ID, or `<top>@<pipe>` for a consolidation. A redo that works beside a paused thrower uses `<unit>+<pipe>` for its worktree. A pipe ID of exactly 5 hex characters would be misread as a node segment, so don't name a pipe like one.

## File format

```markdown
---
id: checkout.4f1a2
---
↑ [Checkout redesign](checkout.md)

# Stripe backend update {#checkout.4f1a2}
Move payment capture to Stripe's Payment Intents API. ...

## Webhook router {#checkout.4f1a2.0c93e}
Receives and verifies Stripe events. ...

### Solution
...

## Refunds {#checkout.4f1a2.b7d05}
→ [checkout.4f1a2.b7d05](checkout.4f1a2.b7d05.md): Partial and full refunds against captured payments.
```

- Each file starts at `#` for its own node. When the UI joins files, it shifts each file's headings down by its depth.
- **Child endeavors are the next heading level down and carry a full `{#id}`**, so a grep for an ID finds the node wherever it lives. The Answer sits under a `Solution` heading one level down, with no ID.
- A child in its own file keeps its heading in the parent, followed by one stub line: a link plus its summary.
- Every file except the root's starts with a link to its parent.
- The root's frontmatter holds `pipeline: <id>` (see [Pipes and pipelines](#pipes-and-pipelines)). Where it sits in the sidebar is `layout.json`'s.

## Splitting

Code decides where to split files, not an agent.

- **Budget:** each file's own content (its node plus inline descendants) stays under ~3k tokens. **A program constant, not a setting** (`SPLIT_BUDGET_TOKENS`): it decides how the repo's files are laid out, so everyone on a project must use the same value.
- **Split:** over budget → move the largest inline child sub-tree into its own file, until the file fits.
- **Depth:** headings stop at H6, so a node that would need H6 or deeper is split out regardless of size.
- **Hysteresis:** a child merges back inline only when everything fits under ~¼ of the budget.
- **Conversation files don't count** toward the budget.

## Reading and traversal

- **Down:** the Sections headings and stubs. **Up:** the parent link, or drop the last ID segment. **Sideways:** through the parent.
- **Breadcrumb read** (`breadcrumb`): the target node in full plus only its ancestors' bodies up to the root. Each step up costs at most one budget's worth of tokens.
- **A unit as one tree:** a consolidated pipe's first message gives its batch as one tree with Answers in full; context nodes (already past the pipe) are marked as such.

## References and dependencies

References use the **node ID**, which B-aide resolves whether the node is inline or in its own file and keeps through splits:

```markdown
Depends on: [Ledger](checkout.e81d4.31af0)
```

**What `Depends on:` means now** (decided 2026-12-14): **information for agents, not a gate.** Agents pass dependencies as a `depends_on` parameter to the tree tools, never as text, and code writes the lines in one format, checks every ID exists, and rejects cycles (including a node depending on its own ancestor); `offer_approval` on a node pipe refuses a dangling one. **Nothing in B-aide waits on a dependency.** A pipe that reads a node sees its `Depends on:` lines, and what it does about one (note it, order the work, throw a concern) is up to its prompt. A wait in B-aide itself (a consolidation not starting while a node in its batch depends on something outside the sub-tree without a current approval) is [open](#open).

## Answers, Sections and conversations

- **An Answer** is the Solution heading's body. A node pipe writes it with `write_answer`.
- **Sections:** a node pipe shapes children with `create_child`, `update_child` and `delete_child`, which write at once. A node has an Answer *or* Sections; the tools refuse a node with both.
- **A run's conversation** is a file in the root's worktree, `<unit>.<pipe>.dialogue.md`: each turn starts with the speaker in bold (`**Claude:**`, `**Brennan:**`), and the agent writes with `reply`. It's committed with the run's approval and then removed, so the version just before that commit is the whole conversation, which `history` returns.
- **Findings:** an agent's turn can end with a collapsed `<details>` block of what it learned (file paths, constraints, approaches ruled out), so a fresh session after a cold start reads both and nothing lives only in context.

  ```markdown
  **Claude:** Partial refunds only need a new caller. Should they
  be allowed on disputed payments?

  <details><summary>Findings</summary>

  - `server/api.ts` `validateRefund` already checks amounts
  - Disputed payments are flagged by `dispute_status`

  </details>
  ```
- **Reopening an approved node** is your press: Start on a pipe that has already approved it, or writing on the node, runs the pipe again on its whole unit once its wait is met. Later pipes' approvals then go stale.
- **A run that ends without calling a verb is waiting on you:** its reply is the question.

## Agent tools

B-aide runs an MCP server, a thin layer over its local API, attached to every session it starts with only the tools that session's role gets. **Every change an agent makes to B-aide's files goes through these tools**: the agent passes structured data, and code checks it and writes. Each tool's schema description says what it takes; the wording lives in `server/pipeline/tools.ts`, `server/rules/legislator.ts` and `server/pipes/plumber.ts`.

| Tool | Who gets it | Does |
|---|---|---|
| `offer_approval({ summary })` | every agent pipe | Commits the work, runs the pipe's mechanical rules (failures come back as the result), then waits for your Accept or lands, as Approves says |
| `throw_concern({ target: { pipe, nodes? } \| "self", reason })` | every agent pipe | Pauses this run with its work kept and sends work back; `"self"` asks you |
| `reply`, `breadcrumb` | every agent, the legislator and the plumber included | Write a turn; read a node and its ancestors |
| `suggest_change({ kind: "rule" \| "pipe", name?, proposal })` | every agent pipe | Stored with the project and shown on the card with Accept and Dismiss |
| `write_answer`, `create_child`, `update_child`, `delete_child` | node pipes | Build an Answer or Sections |
| `history` | node pipes and consolidated pipes | A node's earlier conversation with this pipe, as its approval closed it |
| `write_rule`, `write_rule_file`, `delete_rule` | the legislator | Change one rule, checked at once |
| `write_pipe` | the plumber | Change one pipe's fields and prompt, checked at once |

## Links to files

Decided 2026-11-27. When an agent mentions a file, it links it: a markdown link to the file's absolute path in the worktree it works in, with the line where one matters. The UI opens it the way the OS opens any file link.

## Git

```
complete                          ← you sign off on merges into this branch
└─ b-aide/checkout                ← one branch per root: its ID
   └─ b-aide/checkout@scope       ← one per consolidated unit, while pipes work on it
b-aide/_layout                    ← B-aide's own branches start with _
```

- **`complete`** is the branch you point B-aide at when setting up a repo: a role, not a name. It may be `main`, or `dev` where a pipe after Sign-off carries it on to `prod`.
- **Endeavor branch** `b-aide/<root>`: created with the root, off `complete`, in the root's worktree. Node-unit runs share that worktree; every approval lands on this branch.
- **Unit branches** `b-aide/<top>@<pipe>`: forked from the endeavor tip at a consolidated unit's first run, in its own worktree, used by every pipe on that unit in turn, and removed once the next pipe isn't an artifact pipe. Nodes aren't branches: everything lands as commits on the one endeavor branch.
- **After Sign-off** the endeavor branch and every worktree of the root go. Pipes after the merge run in a worktree detached at `complete`'s tip and land on `complete`.
- **Worktrees** live under `~/.b-aide/wt/<project key>/<id>` (short, for MAX_PATH; the key is a short hash of the folder). Every worktree B-aide makes gets the project's **setup command** when it's made (not again later), a copy of every env file git ignores in the project folder (names starting `.env`, `node_modules` skipped), and a `$PORT` of its own (from 5200). The project's `.env` is what sessions' `${VAR}` values come from.
- **Authorship:** every commit B-aide makes is authored by you (the repo's git identity). Co-author trailers follow: the agent that did the work (its model), then B-aide. A commit with no agent's work in it names B-aide alone. `git log --grep "Co-Authored-By: B-aide"` lists everything made through B-aide.

**Trailers**, all written by code:

| Trailer | On | Names |
|---|---|---|
| `B-aide-Pipe: <pipe>` | An approval | The pipe that approved |
| `B-aide-Unit: <unit>` | An approval | The unit it ran on |
| `B-aide-Node: <id>` | An approval, one per node it covers | The nodes; currency and staleness read these. None on an approval that brought its own input |
| `B-aide-Pipe-Version: <hash>` | An approval by an agent pipe | The last commit that changed the pipe's folder when its session's system text was built |
| `B-aide-Override: <rule> (<reason>)` | An approval or a sign-off commit, when you overrode a rule | The rule and your reason |
| `B-aide-Marked:` | An approval you gave with Mark <pipe> done | That no steps ran |
| `B-aide-Endeavor: <root>` | A sign-off merge | The root signed off |
| `B-aide-Rule: <name>` | A rule change (the legislator's Save) | The rule |
| `B-aide-Pipe-Edit: <id>` | A pipe change (the plumber's Save, or the form's) | The pipe |
| `B-aide-Pipeline: <id>` | A pipeline change (the Pipelines tab) | The pipeline |
| `B-aide-Prompted-By: <pipe> on <node>` | A rule or pipe change an escalation or suggestion started | The run that prompted it |
| `B-aide-Hand-Edit` | **Not built.** A commit of your own edits, before a git move | Nothing: it marks the commit as yours |

### Three git moves

**B-aide's code does all of a project's git on its own branches**, and every piece of it is one of three moves (Propagate, the fourth, went with the pipeline: rules are read from `complete`'s tip, so nothing is cherry-picked onto endeavor branches).

| Move | What it does | Used for |
|---|---|---|
| **Fork** | A branch (or a detached HEAD) and a worktree off a tip, set up with the setup command, env files and a port | The endeavor branch off `complete`; a unit's worktree off the endeavor tip; a redo beside a paused thrower; Sign-off's worktree; a pipe after the merge, detached at `complete`; the legislator's and plumber's worktrees, detached at `complete` |
| **Record** | A commit authored by you with code's trailers, in a worktree or without one (`git commit-tree`) | The root's first commit; `Instantiate B-aide`; an edited setup command; rule, pipe and pipeline changes on `complete` |
| **Integrate** | Brings the target in, checks, then advances the target | An approval onto the endeavor branch (or onto `complete` after Sign-off); Sign-off's merge into `complete` |

**An approval lands like this:** the unit's worktree is committed, the endeavor tip is merged into it (a conflict stops there, with markers left for the agent, not counted toward escalation), the pipe's mechanical rules run, and one squashed approval commit lands on the tip. If the tip moved meanwhile, or before your Accept, it goes round again.

**Sign-off's merge:** Sign-off prepares in a fresh worktree forked from the endeavor tip with `complete` merged in, runs its rules there, and on your Sign off makes one `--no-ff` merge commit (`complete` and the endeavor tip as parents), so `git log --first-parent complete` reads as a timeline of sign-offs and configuration changes. It prepares again whenever `complete` or the endeavor tip moves.

**Every advance is a compare-and-swap** (decided 2026-11-27). Code moves a branch only if it still points where code last saw it: `git update-ref refs/heads/<branch> <new> <old>`, or, when the branch is checked out (the endeavor branch in its worktree; `complete` in your folder), by fast-forwarding that worktree after checking its HEAD is still `<old>`. Uncommitted files there stay unless the move changes the same file, and then it's refused, naming them. Git's own ref lock is the only lock.

**Hand edits** (decided 2026-11-27, **not built**): you can edit any folder B-aide shows you, your project folder and any worktree a link opens. The design is that before any move touches a worktree, code records what B-aide didn't make as a commit authored by you with a `B-aide-Hand-Edit` trailer, so nothing is lost on a merge. Today a move that would change a file you've edited is refused, naming it, and you commit or stash it yourself.

**Your own commits on `complete`** are allowed: they're outside B-aide's checks, and every endeavor takes them in at Sign-off, where its rules run on the combination. Sign-off's report lists what else on `complete` would go out with the pipes after the merge.

### Setting up a repo

Decided 2026-11-19; reworked 2026-11-25. Adding a project is one flow, on `/setup` and in Settings > Projects alike: the folder, the checks, **Complete branch** (local branches, defaulting to the folder's current one), **Setup command** (suggested, editable), and the env files found. **Set up** saves the settings and makes the scaffolding commit.

- **Any folder:** a git repository is attached as it is. A folder that isn't one gets `git init` on `main` and an `Initial files` commit (respecting any `.gitignore`), authored by you; an empty folder gets the scaffolding commit as its first.
- **Checks:** git 2.38 or later; a repository has at least one commit; no `b-aide/*` branches yet. **Not built:** B-aide downloading its own git when none is installed.
- **No import.** Existing code isn't described by nodes; pipes read it as they need.
- **Scaffolding writes only what has content**, one commit on `complete` titled `Instantiate B-aide`: `b-aide/README.md`, and `b-aide/settings.json` only if you edited the setup command. **No pipeline, pipes or rules**: those are yours, made in the app or copied from your library. A project with no pipeline can't start a root until it has one. Re-running setup writes nothing new.
- **B-aide's settings live on your machine**, in `~/.b-aide/config.json`: the legislator's and plumber's models and turns, the coming-back thresholds and `escalateAfter`, one set for every project. A pipe's own model, effort and turns are in its `pipe.md`, versioned with the project.
- **The one project setting is an edited setup command**, in `b-aide/settings.json`, read only from `complete` and written only as a commit there (a draft in Settings with Commit and Discard). Per project but on your machine, in `config.json`: the folder, and which branch is `complete`.
- **When your folder has `complete` checked out,** code moves `complete` by fast-forwarding that folder (after checking its HEAD), so `git status` stays clean.
- **The setup command** is suggested from the lockfiles:

  | Lockfile | Suggested command |
  |---|---|
  | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` |
  | `package-lock.json` | `npm ci` |
  | `yarn.lock` | `yarn install --immutable` (Yarn 2+) or `--frozen-lockfile` (1.x) |
  | `bun.lock` / `bun.lockb` | `bun install --frozen-lockfile` |
  | `uv.lock` | `uv sync --frozen` |
  | `poetry.lock` | `poetry install --no-root` |
  | `Gemfile.lock` | `bundle install` |
  | `Cargo.lock` / `go.sum` | `cargo fetch` / `go mod download` |

  Several lockfiles (a monorepo) join with `&&`; none means no setup. It runs when a worktree is made. **Not built:** re-running it in a worktree when a run edits the manifest or lockfile.

## Open

- **A wait on dependencies** (2026-12-14). Today `Depends on:` is information for agents ([References and dependencies](#references-and-dependencies)). Should B-aide itself hold a consolidation back while a node in its batch depends on a node outside the sub-tree that has no current approval? To decide when you design your pipeline.
- **Hand edits recorded before a move** (decided 2026-11-27, not built). See [Three git moves](#three-git-moves).
- **Repository size** (noted 2026-11-27). Git keeps every version of every file; each version of a large binary adds about its full size. Before projects with media: a default `.gitignore` or Git LFS. History isn't cleared to save space: approvals' trailers, `history` and the stale check read it.
