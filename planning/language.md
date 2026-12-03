# B-aide planning language

Draft, 2026-11-10. This is how B-aide stores a design as a tree of markdown files. Once B-aide exists it will have its own place for plans; until then, they live in `planning/`.

## Scope: programming first, room for more

Decided 2026-11-27. **B-aide is built for programming projects first**: an MVP for its author's own use. Build sessions write code, review commands run the project's tools (`tsc`, tests, lint), and worktrees get a setup command, env files and a port.

**The design stays open to projects that aren't code**, such as scoping a band's tour town by town, with a node per town and Dialogues on how to investigate each one. Most of the design already carries over:

- **Carries over unchanged:** the endeavor tree, Dialogues and Answers, scoping into tasks, rules as the project's own instructions and checks, and git as the record underneath. Git keeps the files well formed and the history whole whatever the files hold, and the user only meets it where they choose to (see [Git](#git)).
- **Programming-shaped, to adjust later:** the build session's tools (Bash), the setup command, `$PORT` and env files, review commands' examples, the scaffolded `feature` publish rule (a `git push`), and wording that says "code". A project of documents would have a build session that researches and writes, review that's mostly agent rules or simple document checks, and a publish rule that exports files instead of pushing.

**So when designing anything new:** keep what's specific to programming in rules, defaults and wording, not in the mechanism. If a step would only make sense for code, say so where it's decided.

**A fixed chain now, maybe a user-defined one later** (noted 2026-11-27). The first release has one fixed chain of steps: Dialogue, scoping, build, review, publish. Someday the chain itself may be the user's: they define a step, give it a prompt, and wire its outcomes (run; on an issue, report to step X; on success, hand off to step Y). That's far from designed. It's here so that choices which look odd for a fixed chain make sense: each step should keep its own rule type, its own inputs and outputs, and its failure route as something it states, rather than reaching into another step. The git between steps already reduces to a few moves that any chain could reuse (see [Git](#git)); edit rules were removed partly because they ran inside another step instead of being one.

## Concepts

There is one kind of node, the **Endeavor**: a title and an explanation. The first sentence of the explanation is its summary (keep it under ~25 words); it's copied into the parent wherever the endeavor is listed.

Every endeavor has exactly one response:

- **Solution**: a leaf; how the endeavor gets done. It holds an **Answer** (the decided result), a **Dialogue** (a conversation working toward one), or both. See [Solutions](#solutions).
- **Sections**: a list of child endeavors, each of which gets its own response.

Status is worked out from the files and git, not stored:

| State | Meaning |
|---|---|
| open | no response yet |
| sectioned | has Sections |
| discussing | has a Dialogue, no Answer (including a sectioned node whose children are being rearranged) |
| solved | has an Answer only |
| reopened | has an Answer and a Dialogue |
| built | solved, and a build commit for it is on the endeavor branch (on `complete` once the root is signed off) |
| stale | built, but the Answer changed after the build commit |

A design is **fully designed** when every leaf endeavor is solved.

**How a root ends** (decided 2026-11-27). For any other node, built is done. For the root, everything built is when sign-off can start, so it has two more states, both worked out rather than stored, like every other state:

| State | Meaning | Read from |
|---|---|---|
| signed off | merged into `complete` | git: a sign-off commit on `complete` with its `B-aide-Endeavor:` trailer |
| shipped | a finished publish procedure started from a commit that contains it | B-aide's record of procedures |

Nothing is written into the root's file when it ends: that would be a commit on `complete` after shipping, unshipped itself. The root's pill says where it is (Dialoguing, Building, Aborted, Shipped, ...); there are no status groups (the Planned, Working and Complete groups and the stored `planned | working` lifecycle were dropped 2026-12-03 for [folders](#folders)).

An aborted root ships by **Publish again** on its card, by riding along with a later root's procedure, or by **Mark shipped** when you shipped it by hand (decided 2026-12-03; Ship later is gone, see [agents.md](agents.md#publish)). A shipped root is read-only, read from `complete`, where its files are; it shows the same pages as any root. **It's never reopened:** a change after sign-off is a new root endeavor. **Nothing is deleted or archived:** every root stays where you put it.

### Folders

Decided 2026-12-03. A project's sidebar is **folders you make, and root endeavors in them**, arranged as you like: folders nest, and anything moves by dragging.

- **A layout file, not file moves.** The arrangement lives in one file, `layout.json`: a flat list in display order of every folder (its ID and name) and every root (its ID), each naming its parent folder. Moving a root or a folder rewrites only this file: no endeavor file moves, so no root's branch is touched.
- **Its own branch.** `layout.json` is committed to the project's `b-aide/_layout` branch, which holds nothing else and is never merged. Code commits a move there without checking it out (git's plumbing writes the tree and commit directly) and pushes it, and fetches it when the project opens, so the layout follows you across machines. It's never on `complete`, so arranging folders is never something a publish procedure ships. Two machines' moves merge per entry; the later one wins on the same entry.
- **New things go into the selected folder** (the highlighted one, the folder last clicked; clicking it again deselects it), or the top level. **+ Folder** adds "New folder" with its name ready to edit; double-click a folder's name to rename it. **+ Endeavor** opens a [new root](#a-new-root).
- **Deleting:** a folder or a draft shows an X on hover, and asks first (`window.confirm`, Electron's own message box). A deleted folder's contents move up to its parent, in its place. A root can't be deleted (nothing is), only moved.
- A root missing from `layout.json` (made on another machine before its layout synced, say) shows at the top level.

### A new root

Decided 2026-12-03. **+ Endeavor** opens a draft: **Title** and **Publishes as** (one of the project's publish rules, defaulting to the first) side by side, then the message box. There's no explanation field: your first message is the explanation, and sending it starts the Dialogue. Send waits until both fields are set. A draft lives only in B-aide's own state on that machine, listed as "Untitled" (or its title) where it was made. **Sending creates the root:** its slug comes from the title (lowercase letters, digits and dashes, made unique among the project's roots, never renamed after, since every file name starts with it), code creates its file and endeavor branch, and its Dialogue session starts on your message. **Your message is both** (decided 2026-12-03): the root's explanation, and your opening turn in its dialogue file, so the Dialogue reads whole; finalizing rewrites the explanation.

Runtime state that the structure can't show either (which agent is working on a node, whether it's blocked) belongs in B-aide's own task state, not in these files. **Where that state lives** (decided 2026-12-03): one `state.json` per project, in `~/.b-aide/projects/<project key>/`, written whole and atomically (a temp file, then a rename), so it survives a restart and can be read or fixed by hand. Task runs, procedures, rule suggestions, drafts and each session's record (its ID, last call time and context size) are in it.

## Where files live

```
<project>/
  b-aide/
    rules/                # see rules.md
      dialogue/
      scoping/
      build/
      edit/
      review/
      publish/
    endeavors/
      checkout/
        checkout.md
        checkout.4f1a2.md
        checkout.4f1a2.b7d05.md
        checkout.e81d4.md
```

- **In the project repo**, under a plain (not hidden) `b-aide/` folder that B-aide scaffolds. The design is versioned and reviewed with the code. Hidden folders are skipped by ripgrep and most editor search by default, so agents would miss them.
- **One flat folder per root endeavor.** Folder depth doesn't cost anything on modern filesystems; flat wins because one listing shows the whole endeavor, sorting by name keeps each subtree together (children share their parent's prefix), and paths stay well under Windows' 260-character MAX_PATH.
- `~/.b-aide/` stays for app config (recent folders and so on), not design content.

## IDs

- A node's ID is its parent's ID plus a segment of 5 random lowercase hex characters: `checkout.4f1a2.b7d05`.
- **Segments are random, not sequential.** Two agents on separate git branches can each create a child of the same node without coordinating. A segment only has to be unique among its siblings (1,048,576 possibilities), so collisions are very rare. The validator rejects a duplicate sibling segment if one ever appears, for example after a merge.
- **Segments are stable IDs, not positions.** Sibling order lives in the parent's Sections list, so reordering edits only the parent and never renames a file.
- The root segment (`checkout`) is a slug chosen when the endeavor is created and never renamed, because every file name starts with it.
- An ID addresses a node whether it's inline or in its own file. The resolver looks for `<id>.md` first, then for a heading tagged `{#<id>}` in the nearest ancestor's file.
- Moving a node to a different parent changes its ID and its descendants' IDs. B-aide does this as one operation and updates every reference.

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

- Each file starts at `#` for its own node. When the UI joins files together, it shifts each file's headings down by that file's depth.
- **Child endeavors are the next heading level down and carry a full `{#id}`.** A Solution is the next heading level down, titled `Solution`, with no ID. A full ID on every heading means a grep for `checkout.4f1a2.b7d05` finds the node wherever it lives. GitHub shows `{#id}` as literal text; that's accepted, since agents and B-aide read these files far more than GitHub does, and a visible ID is easy to point at.
- A child that lives in its own file keeps its heading in the parent, followed by one stub line: a link plus its summary.
- Every file except the root's starts with a link to its parent. The ID already implies the parent; B-aide writes this link and checks it so plain markdown viewers can navigate up.
- Root frontmatter also holds `publish: <rule>`, the kind of change you picked when creating it (see [agents.md](agents.md#publish)). Where the root sits in the sidebar isn't in its file: that's `layout.json` ([Folders](#folders)).

## Splitting

Code decides where to split files, not an agent.

- **Budget:** each file's own content (its node plus inline descendants, not counting split-out files) stays under a token budget. ~3k to start. **A program constant, not a setting** (decided 2026-11-19): it decides how the repo's files are laid out, so everyone on a project must use the same value, or each person's B-aide would re-split what another's merged back. B-aide's developers tune it from real endeavors; a new value re-splits each repo once, in one commit, and hysteresis keeps it from flipping after.
- **Split:** over budget → move the largest inline child subtree into its own file. Repeat until the file fits.
- **Depth:** headings stop at H6, so an inline node that would need H6 or deeper is split out regardless of size.
- **Hysteresis:** merge a child back inline only when everything fits under ~¼ of the budget, so nodes near the line don't flip on every edit.
- **Timing:** run between agent tasks or on commit, never while an agent is editing.
- **Dialogue files don't count** toward the budget (see [Solutions](#solutions)).

## Reading and traversal

- **Down:** the Sections headings and stubs.
- **Up:** the parent link, or drop the last ID segment.
- **Sideways:** through the parent.
- **Breadcrumb read:** one tool call returns the target node in full plus only the bodies of its ancestors up to the root. Agents start there and open full parent files only when they need sibling detail.
- Because of the budget, each step up costs at most one budget's worth of tokens, so climbing past where the user guessed is cheap.

## References and dependencies

Markdown can link into a file (`file.md#heading-slug`), but renderers build those anchors from the heading text: they break on rename and get `-1` suffixes for duplicates. They'd also break when a node is split out to its own file.

So references use the **node ID** and B-aide resolves them:

```markdown
Depends on: [Ledger](checkout.e81d4.31af0)
```

That works whether the Ledger is inline or in its own file, and it survives splits and merges. B-aide reads `Depends on:` lines to order builds (see [Build](#build)).

## Solutions

A Solution has an **Answer**, a **Dialogue**, or both.

```markdown
## Refunds {#checkout.4f1a2.b7d05}
Partial and full refunds against captured payments. ...

### Solution
Refunds go through Stripe's Refund API, keyed by the original PaymentIntent. ...
```

- **The Answer** is the Solution heading's body: the decided result, written to be built from.
- **The Dialogue** is where you and the session work toward an Answer inside the files, instead of in chat. Each turn starts with the speaker in bold (`**Claude:**`, `**Brennan:**`); headings stay reserved for endeavors and Solutions.
- **Findings:** a Claude turn can end with a collapsed `<details>` block of what the session learned that bears on the decision (file paths, constraints, approaches ruled out and why). You read the message; a fresh session after a cold start reads both, so nothing it learned lives only in its context. Markdown viewers, GitHub included, show `<details>` collapsed. Condensing uses the findings when writing the Answer.

  ```markdown
  **Claude:** Partial refunds only need a new caller. Should they
  be allowed on disputed payments?

  <details><summary>Findings</summary>

  - `server/api.ts` `validateRefund` already checks amounts
  - Disputed payments are flagged by `dispute_status`

  </details>
  ```
- **The Dialogue lives in its own file**, `<id>.dialogue.md`, next to the node; the UI shows it inline. It doesn't count toward the split budget and isn't included in breadcrumb reads, so a long conversation neither pushes siblings out into their own files nor leaks into other agents' context.
- **Condensing ("finalize"):** the session finalizes once you've agreed to the decisions (you say "let's do A" and nothing is left open), or when you tell it to. It calls `finalize_answer` or `finalize_sections`, and B-aide makes two commits:
  1. **Pre-writeup:** commits the dialogue file as it stands, the full conversation.
  2. **Writeup:** the session condenses the Dialogue into the Answer and deletes the dialogue file; B-aide commits that. You review it like any other change.

  The full conversation is always the version just before the writeup commit, so the `history` tool (see [Agent tools](#agent-tools)) can return it when a session wants to know how a decision was reached.
- **Who commits:** Dialogue sessions never commit. They share the endeavor worktree, so B-aide makes every planning commit there. Between condensings the dialogue file is simply uncommitted on disk. (Build sessions don't commit either: B-aide commits each task on `submit`; see [agents.md](agents.md#build-session-git-and-tools).)
- **Solution → Sections:** when a Dialogue shows the endeavor has several parts, the session shapes the children with three tools, `create_child`, `update_child` and `delete_child`, which write immediately (uncommitted, like the dialogue file). Then `finalize_sections` condenses what was decided for the whole into the endeavor's explanation and closes the Dialogue with the same two commits. What was decided about one child goes in that child's explanation. What's still open about one child becomes its **seed**: an opening Claude turn in that child's new Dialogue that sets out where the discussion stands, so the open question turns up where you'll pick it up. A seed summarizes; it never moves your turns, which code couldn't verify, and the full parent conversation stays reachable with `history`. A node has a Solution *or* Sections, so the parent's Dialogue is always condensed before the switch.
- **Rearranging Sections:** a Dialogue can also open on a sectioned node, about the split itself; replying after `finalize_sections` opens one. Merging, re-scoping, deleting or adding children is judgment, so there's no mechanism per case: the session uses the same three child tools and finalizes with `finalize_sections`. Deleting a built child removes the node, not its code; what happens to that code is part of the parent's judgment, written into a child's explanation (e.g. a replacement that removes it). A child whose Answer a change invalidates gets `reopen`. Purely mechanical changes (reorder, rename, add an empty child) are UI actions with no session.
- **Reopening:** adding a Dialogue to a solved Solution reopens it. The session stays open after finalizing, so if you object ("wait a second!") it simply replies, which reopens the node. Solved and reopened are never flags; they follow from whether the node has an Answer and a dialogue file.

## Sessions

- **One session per Solution's Dialogue, resumed while its cache is warm.** Its line of reasoning lives in the dialogue file, so when a Dialogue is reactivated after the prompt cache has expired, B-aide starts a fresh session that reads the breadcrumb and the dialogue file instead of resuming, unless the old session is small enough that resuming costs no more (see [agents.md](agents.md#dialogue-session)).
- **Builds get a fresh session** per build task, working from the condensed Answers rather than the planning conversation, to keep its context lean.
- **B-aide starts every session itself**, as a separate process. Sessions don't spawn subagents to do B-aide's work, so results land in files and git instead of piling up in a parent session's context.
- **Claude speaks into the files.** Design conversation happens in Dialogues, not chat. Operational output is still open (see [Open](#open)).

## Agent tools

B-aide runs an MCP server, a thin layer over its local `/api`, and attaches it to every session it starts. It's the agent's single way into B-aide. **Every change a session makes to B-aide's files goes through these tools** (dialogue turns, Answers, new nodes, build plans): the session passes structured data, and code validates it and writes the files. Sessions that only design or plan therefore get no file-writing tools.

| Tool | Does |
|---|---|
| `breadcrumb` | The target node in full plus its ancestors' bodies up to the root |
| `submit` | Build session only: commit and apply the task in its worktree, run the mechanical rules while the session waits, then hand it to the review session and merge if all pass (see [Merging a task](#merging-a-task)) |
| `reopen` | Open a Dialogue on a node and pause; with a task's ID, a build session asks for help in the task's Dialogue |
| `submit_plan` | Scoping session only: validate a build plan and, if valid, render `<id>.build.md` (see [agents.md](agents.md#scoping-session)) |
| `history` | A node's full Dialogue from its last pre-writeup commit |
| `reply` | Post a turn (message, Findings) in a Dialogue; code writes it into the dialogue file. Dialogue sessions, and build sessions in their task's Dialogue |
| `finalize_answer` | Dialogue session only, on finalize: the Answer; code writes it into the node and deletes the dialogue file |
| `create_child` | Dialogue session only: a new child (title, explanation, optional `depends_on` and seed); code assigns the ID and writes it |
| `update_child` | Dialogue session only: change a child's title, explanation or `depends_on`; its ID stays |
| `delete_child` | Dialogue session only: delete a child and its subtree, with a reason |
| `finalize_sections` | Dialogue session only, on finalize: the endeavor's revised explanation and optional `depends_on`; code writes it, deletes the dialogue file and makes the two commits |
| `verdict` | Review session only: pass or fail for one review rule, with the problems found and an optional rule suggestion (see [agents.md](agents.md#review-session-verdict)) |
| `write_rule` | Legislator only: a rule's frontmatter as fields plus its body; code checks it all and writes `SKILL.md` (see [agents.md](agents.md#legislator)) |
| `write_rule_file` | Legislator only: a script in a rule's folder, nowhere else |
| `delete_rule` | Legislator only: remove a rule or one of its files |
| `try_rule` | Legislator only: run a rule's command on the current code, sample files or the prompting commit, as the hook or `submit` would |

Full descriptions, checks and error wording for every tool are in `server/prompts/tools.md`.

A terminal command can sit on the same API for people to use; agents use the MCP tools.

## Links to files

Decided 2026-11-27. When an agent mentions a file, it links it: a markdown link whose target is the file's absolute path in the worktree it's working in, with the line where one matters. Agents know their worktree (the first message names it), so the link always points at the copy the agent meant, not your folder's older one. B-aide's UI opens it the way the OS opens any file link, in whatever opens that file for you. No setting. Opening a worktree file means you may edit it there, which is safe: [hand edits](#four-git-moves) are recorded before the next move.

## Git

```
complete                                ← you sign off on merges into this branch
└─ b-aide/checkout                      ← one branch per root endeavor: its ID
   ├─ b-aide/checkout.4f1a2.build.1     ← one branch + worktree per build or fix task: its ID
   └─ b-aide/checkout.fix.1
b-aide/_layout                          ← B-aide's own branches start with _
b-aide/_rule.3
```

**Branch names are IDs** (decided 2026-12-03; was `b-aide/<root>/<segment>`, which git refuses: `refs/heads/b-aide/checkout` is a file, so `b-aide/checkout/4f1a2` can't be created beside it). An endeavor's branch is `b-aide/<root id>` and a task's is `b-aide/<task id>`; root slugs have no dots, so the two never collide. B-aide's own branches (the [layout](#folders), the legislator's) start with `_`, which a slug never contains, so no root name is ever reserved and a new kind of branch can't clash with an existing root.

- **`complete`** is the branch you point B-aide at when setting up a repo: a role, not a branch name (decided 2026-11-19). You pick an existing branch, by default the project folder's current one; it may be `main`, or `dev` where `dev` holds the latest working build and a publish rule carries it on to `prod`. A root endeavor merges into it only when you sign off. See [Setting up a repo](#setting-up-a-repo) for what follows when your own folder has it checked out.
- **Endeavor branch:** created when the root endeavor is created, so planning commits have a home that isn't `complete`. Dialogue sessions run in that branch's worktree.
- **Task branches:** one per build task, branched from the endeavor branch, each in its own worktree under a short path, `~/.b-aide/wt/<project key>/<id>` (for MAX_PATH; the project key is a short hash of the project folder, since two projects can both have a root `checkout`).
- **Authorship** (order decided 2026-11-19): every commit B-aide makes, planning and build alike, is authored by you (the repo's configured git identity) and pushed with your credentials. Co-author trailers follow, in order: the agent that did the work (the model, such as Claude Opus 5.5, or whichever agent is attached in future), then B-aide. A commit code makes with no agent's work in it (a sign-off, `Instantiate B-aide`, bringing a publish step's commits into `complete`) names B-aide alone.

  ```
  B-aide-Task: checkout.4f1a2.build.1
  B-aide-Node: checkout.4f1a2.b7d05
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Co-Authored-By: B-aide <b-aide@users.noreply.github.com>
  ```

  `git log --grep "Co-Authored-By: B-aide"` lists everything made through B-aide. The email is a placeholder: GitHub shows a co-author's avatar only when the email belongs to a GitHub account, and otherwise shows the name alone.
- **Trailers** (gathered 2026-11-19), all written by code:

  | Trailer | On | Names |
  |---|---|---|
  | `B-aide-Task: <task-id>` | Every task's commit, build or fix | The task that made the commit |
  | `B-aide-Node: <id>` | A build task's commit, one per node | A node it built; the stale check reads these. Never on a fix task |
  | `B-aide-Override: <rule> (<reason>)` | A task's commit, when you granted an override | The overridden rule and your reason |
  | `B-aide-Prompted-By: <task-id>` | A rule change's commit, when a task prompted it | The escalated or reviewed task |
  | `B-aide-Endeavor: <root id>` | A sign-off merge | The root endeavor signed off |
  | `B-aide-Hand-Edit` | A commit code made of your own edits in a folder | Nothing: it marks the commit as yours, made by hand |
- **Worktree setup:** <a id="worktree-setup"></a>every worktree B-aide creates (endeavor, task, the sign-off worktree, and the publish worktree) gets the project's dependencies installed, so build sessions and review commands can use the project's tools. The project sets a **setup command** when the repo is set up; B-aide suggests one from the lockfile (see [Setting up a repo](#setting-up-a-repo)). With pnpm, packages are hard-linked from its global store, so an unchanged lockfile installs in seconds and uses little disk. When a task's change touches the manifest or lockfile, `submit` re-runs setup in that worktree before its checks. **Env files** (decided 2026-11-19): every worktree also gets a copy of every env file git ignores in the project folder, the files `git ls-files --others --ignored --exclude-standard` lists whose name starts with `.env` (skipping `node_modules`), so `.env.local` and a monorepo's `apps/web/.env` come along; tracked ones arrive through git. They're re-copied into every worktree when they change. The root `.env` is still what agent sessions' `${VAR}` values come from. `$PORT` is set in the process's environment, and dotenv-style loaders don't override a variable already set, so a hard-coded `PORT` in `.env` doesn't defeat per-worktree ports.
- **Rule changes** (decided 2026-11-19) are one of two kinds of commit that reach `complete` without an endeavor sign-off (the other is what a publish step brings back from a remote, which may not touch `b-aide/rules/`; see [agents.md](agents.md#publish)): the [legislator](agents.md#legislator) works on a branch off `complete`, your Accept moves `complete` forward, and code cherry-picks the commit onto every endeavor branch, so every branch checks against the same rules. They reach the remote like anything else on `complete`, through a [publish](agents.md#publish) procedure.
- **Rebase short-lived branches, merge long-lived ones.** A finished task rebases onto the endeavor branch's tip. The endeavor branch takes in `complete` by merging, never rebasing, so task branches built on it keep a valid base.

### Four git moves

Decided 2026-11-27. **B-aide's code does all of a project's git on its own branches, and every piece of it is one of four moves.** Steps never do git themselves (a build session may look with `git diff`); publish rules are the only git the project writes, and they act on remotes. So whatever a step is, the git around it is these four, which is what lets steps stay separate (see [Scope](#scope-programming-first-room-for-more)).

| Move | What it does | Where it's used |
|---|---|---|
| **Fork** | A branch (or a detached HEAD) and a worktree off a tip, set up with the setup command, env files and a port | The endeavor branch off `complete`; a task or fix task off the endeavor tip; the legislator's branch off `complete`; the sign-off worktree; the publish worktree at the start commit; the legislator's scratch worktree |
| **Record** | A commit, authored by you with code's trailers, in a worktree or without one (`git commit-tree`) | Writeups and the plan on the endeavor branch; a task's commit at `submit`; `Instantiate B-aide`; an edited setup command on `complete` |
| **Integrate** | Moves a source's work onto a target, checked, then advances the target (below) | A task into the endeavor branch; an endeavor into `complete` (sign-off); a rule change into `complete` (Accept); a publish step's commits into `complete` |
| **Propagate** | Copies one commit onto every endeavor branch with `git cherry-pick -x`, each copy an advance of that branch | Rule changes only: after Accept, and the `b-aide/rules/` part of a hand edit to `complete`. It keeps `b-aide/rules/` identical on every branch without merging `complete` in, which would bring every endeavor signed off since |

**Integrate, the one path.** Every move of work from one branch to another goes through the same steps; what differs is a handful of settings.

1. **Bring the target in.** The target's tip comes into the source: by rebasing a short-lived source, by merging into a long-lived one, or not at all when the source already starts from it.
2. **Conflicts go to the source's owner**, left as markers in its worktree.
3. **Check** the result in a worktree at that commit: the review commands that apply, and agent review rules where the setting says so.
4. **Failures go to the source's owner.** When the source has no session to own it (an endeavor branch at sign-off), code starts one: a fix task.
5. **Wait for you**, where the setting says so.
6. **Advance** the target from the tip seen in step 1 to the new commit, as a fast-forward or a merge commit. If the target moved meanwhile, back to step 1; on that retry the commands run again but agent review isn't repeated, since what it judged hasn't changed.

| Setting | Task → endeavor | Endeavor → `complete` (sign-off) | Rule change → `complete` (Accept) | Publish step → `complete` |
|---|---|---|---|---|
| Bring in | Rebase | Merge (`complete` into the endeavor) | Rebase | None: merged at the advance |
| Owner | The build session | A fix task, started by code | The legislator | You: the step fails |
| Check | Review commands its files select, then agent review rules | Every review command, in a clean sign-off worktree; no agent rules | `write_rule`'s checks on every changed rule | No change to `b-aide/rules/` |
| Waits for you | No | Sign off | Accept | No |
| Advance | Fast-forward | `--no-ff` merge commit | Fast-forward, then Propagate | Fast-forward, or a merge commit (`git merge-tree`) |
| Target moved | Re-apply and re-check | Prepare again | Rebase (the legislator redoes a clash on the same rule) | The step fails; Retry runs it again |

**Every advance is a compare-and-swap** (decided 2026-11-27, extending `complete`'s rule to every branch; **replaces the per-endeavor merge lock**). Code moves a branch only if it still points where code last saw it: with `git update-ref refs/heads/<branch> <new> <old>`, which git applies atomically, or, when the branch is checked out in a worktree (the endeavor branch in the endeavor worktree; `complete` in your folder), by fast-forwarding that worktree after checking its HEAD is still `<old>`. Uncommitted files there (a Dialogue between condensings, your own edits) stay, unless the move changes the same file, and then the move fails and is retried or reported. Git's own ref lock is the only lock, held for no longer than the move; two tasks passing review at once both try, one advances, and the other goes round step 1 again, which is the same work the merge lock made it wait to do.

**Hand edits are recorded before every move** (decided 2026-11-27). You can edit any folder B-aide shows you: your project folder, and any worktree a link opens (see [Links to files](#links-to-files)). Before any move touches a worktree (forking from its branch, integrating into it, propagating onto it), one function runs `git status` there and records whatever B-aide didn't make as a commit authored by you, with a `B-aide-Hand-Edit` trailer; then the move goes ahead. B-aide's own unfinished files are left out, since code knows which it wrote (a dialogue file between condensings, children not yet finalized, a plan draft). There's no file watcher, so a file you're midway through isn't caught between moves. What follows:

- **Nothing is lost on a merge.** A sign-off that changes a file you've edited in your folder used to fail with "commit or stash first"; now your edit is a commit on `complete`, the target has moved, and Integrate's usual path brings it in and prepares again.
- **Hand edits are trusted until sign-off**, like your own commits on `complete`: every endeavor takes them in when it next prepares sign-off, and every review command runs on the result. A hand edit to `b-aide/rules/` is propagated, as before.
- **In a task's worktree,** `submit` commits the whole worktree, so an edit you make mid-build goes into the task's commit; the session's next message says which files you changed.

### Setting up a repo

Decided 2026-11-19; the page reworked 2026-11-25. Adding a project is one flow, on the `/setup` page and in Settings > Projects alike ([settings.md](settings.md#projects)): the project folder, the checks below, **Complete branch** (a dropdown of local branches, defaulting to the folder's current one), **Setup command** (suggested, editable), and the env files found. **Set up** saves the settings and makes the scaffolding commit. `/setup` shows that flow, then your accounts, then Git (optional).

- **Any folder: attach or start a repository** (decided 2026-11-27; was "the folder must be a git repository with at least one commit, and B-aide doesn't run `git init`"). If the folder is already a git repository, B-aide attaches to it as before. If it isn't, B-aide runs `git init` there (local only, no remote), names the branch `main`, and commits what the folder holds (respecting any `.gitignore`) as `Initial files`, authored by you, before scaffolding; an empty folder gets the scaffolding commit as its first. The page says which it will do before you press Set up. This keeps git underneath every project without asking anyone to know it: a project that never pushes still has its whole history, and its publish rule decides what leaves the folder (see [Scope](#scope-programming-first-room-for-more)).
- **Git comes with the app if it's missing** (decided 2026-11-27). On first launch, if no git 2.38 or later is on `PATH`, B-aide downloads one into its own folder and uses that. It has to bring `sh` too, since every command runs under `sh -c` (see [rules.md](rules.md#command-contract)): on Windows that means Git for Windows' portable build, not MinGit, which leaves out the shell. The download is checked against its published checksum. A git on `PATH` always wins, so programmers keep their own.
- **Checks**, each shown on the page with what to do: git is 2.38 or later (B-aide's own copy counts); a repository B-aide attaches to has at least one commit (committing an existing repo's uncommitted work is your call); no branches named `b-aide/*` exist yet.
- **No import.** Existing code isn't described by nodes, and nothing tries to work out endeavors from it retroactively. Endeavors refer to existing code through Reuse and scoping's reading; CLAUDE.md, `.claude/skills/` and `.mcp.json` are picked up as decided.
- **Scaffolding writes only what has content**, as one commit on `complete` titled `Instantiate B-aide`, made like a sign-off (no checkout needed): `b-aide/rules/publish/feature/SKILL.md` (the default rule; see [rules.md](rules.md#publish-rules)), `b-aide/settings.json` only if you edited the setup command (below), and a short `b-aide/README.md` saying what the folder is and that it changes through B-aide. No empty folders (git doesn't track them; `endeavors/` and the other rule types appear when first used). Anything already there is left alone, so re-running setup, or setting up a clone of a repo that already has it, writes nothing new.
- **B-aide's settings live in B-aide's state, not the repo** (decided 2026-11-19): agent models, effort and turn limits, the coming-back thresholds and `escalateAfter` are one set for every project, in `~/.b-aide/config.json`, dialled in by you (see [agents.md](agents.md#measuring-and-tuning)). They describe how B-aide's agents behave and what your account pays, not the project. The split budget is a program constant (see [Splitting](#splitting)).
- **The one project setting is an edited setup command**, in `b-aide/settings.json`. Code works the command out from the lockfiles every time (table below), so the file exists only when you've changed it (adding a step that creates a database per worktree, say): that's about the project, and a collaborator's worktrees need it too. A file in the repo has a copy on every branch, so **code reads it only from `complete`** (`git show <complete>:b-aide/settings.json`), never from a worktree, and **writes it only as a commit on `complete`** when you change the command in the UI, made like `Instantiate B-aide`. In Settings that's a draft with **Commit** and **Discard** (decided 2026-12-03), not a save-as-you-type field like the rest. Endeavor branches never change it (`submit` refuses changes under `b-aide/`, and the legislator touches only rules), so their copies merge cleanly whenever they take in `complete`. It's versioned and travels with a clone. Per project but outside the repo, in `~/.b-aide/config.json`, because they're about this machine: the project folder, and which branch is `complete` (code needs it to find the file).
- **When a folder has `complete` checked out** (likely: your own folder on `main` or `dev`), code moves `complete` by fast-forwarding that folder (`git merge --ff-only <new>`, after checking its HEAD is still the old tip) instead of `update-ref`, which would move the branch under your files and leave `git status` showing the reverse of the new commits. Every move of `complete` builds on its tip, so it's always a fast-forward. Your uncommitted changes are recorded as a commit first (see [hand edits](#four-git-moves)), so they're never in the way and never lost (decided 2026-11-27; was a failed move asking you to commit or stash).
- **Your own commits on `complete`** are allowed: they're outside B-aide's checks, and every endeavor takes them in the next time it prepares sign-off, where its checks run on the combination. **A hand edit to `b-aide/rules/`** would break the rules-identical invariant, so when code finds `complete` moved by a commit it didn't make, it propagates just the `b-aide/rules/` part onto every endeavor branch, as Accept does. Rules are yours to decide, so a hand edit counts as yours.
- **The setup command** is suggested from one table, which also says which edited files re-run setup in a worktree:

  | Lockfile | Suggested command | Re-run when edited |
  |---|---|---|
  | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` | it, any `package.json` |
  | `package-lock.json` | `npm ci` | it, any `package.json` |
  | `yarn.lock` | `yarn install --immutable` (Yarn 2+) or `--frozen-lockfile` (1.x, from `packageManager`) | it, any `package.json` |
  | `bun.lock` / `bun.lockb` | `bun install --frozen-lockfile` | it, `package.json` |
  | `uv.lock` | `uv sync --frozen` | it, `pyproject.toml` |
  | `poetry.lock` | `poetry install --no-root` | it, `pyproject.toml` |
  | `Gemfile.lock` | `bundle install` | it, `Gemfile` |
  | `Cargo.lock` / `go.sum` | `cargo fetch` / `go mod download` | it, `Cargo.toml` / `go.mod` |

  Several lockfiles (a monorepo) join their commands with `&&`; none means no setup. A hand-written command re-runs when any lockfile in the table changes. **Later:** the table becomes per-stack extensions you load (Node, Python, …), so B-aide doesn't assume a stack; it covers the common ones until then.

### Merging a task

Decided 2026-11-19 (replaces the test station; full design in [agents.md](agents.md#review-where-a-task-is-checked)). A task is checked in its own worktree, which has the project's dependencies, copies of the project folder's ignored env files (git doesn't track them, so no worktree gets them on its own; see [Worktree setup](#worktree-setup)) and its own port. Nothing reaches the endeavor branch until every check has passed.

1. The build session finishes and calls `submit`. B-aide commits the worktree and applies the task onto the endeavor branch's tip as one commit, in the worktree; on a conflict it leaves the markers for the build session to resolve (it knows what its changes are for), and the session submits again.
2. The mechanical [rules](#rules) run in the worktree, at that commit, while the build session waits. Tasks are checked in parallel, each in its own worktree.
3. If any agent review rules are selected, a fresh review session reviews the change in the same worktree.
4. A rule fails → back to the build session in its worktree with the failure, then repeat from step 1. If the loop doesn't converge, it escalates to a Dialogue attached to the task, between you and the build session (see [rules.md](rules.md#when-review-fails)).
5. Every rule passes → the task [integrates](#four-git-moves) into the endeavor branch: if the branch hasn't moved since step 1, it fast-forwards to the commit; if it has, code re-applies the task onto the new tip and re-runs the mechanical rules first. There's no per-task human review; your sign-off happens once, on the root's merge into `complete`.

### Rules

Review runs the project's **review rules** (in `b-aide/rules/review/`). All selected rules must pass to merge. The full design, including the other four rule types, is in [rules.md](rules.md); in short:

1. Code selects rules by the files the change touched; no model decides which run.
2. **Review commands** run first, because they're cheap: `tsc`, lint, tests, or the project's own scripts. `submit` runs them while the build session waits, and returns their failures to it directly.
3. **Agent review rules** run last: a fresh **review session** carries them out and must return a verdict for each rule by name.

On failure:
- A mechanical rule sends the command output back to the build session.
- An agent rule sends the review session's problems back.
- If the review session decides **the Answer** is wrong, not the code, it opens a Dialogue on the node (the same path as a build that finds an Answer wrong).

**Conflict prevention:** the build plan records the files each task expects to touch (`files`). B-aide's code runs tasks whose `files` overlap one after the other, never in parallel.

## Build

- **Plan build** is available on any fully designed endeavor, not just the root, so parts can be built while siblings are still being planned.
- It starts a **scoping session** that sizes the work, decides the build order, and splits it into tasks (often just one), recording the files each task works in (its `files`), the existing code it should reuse, and the design nodes it needs. Build tasks don't have to match Sections one-to-one. B-aide then starts one fresh build session per task, each in its own worktree. Detailed design: [agents.md](agents.md#scoping-session).
- **The plan is a file**, `<id>.build.md`, rendered by B-aide from what the scoping session submits: tasks, order, the node IDs each task builds, and its `files`. You can review it before any code is written. "Plan" always means this file.
- **Task IDs** are `<id>.build.<n>` (e.g. `checkout.4f1a2.build.1`); "build" has non-hex letters, so it never clashes with a node segment.
- **Dependencies:** see [Dependencies](#dependencies).
- **Build commits carry a trailer**, `B-aide-Node: <id>`, one per node built, written by B-aide when it commits the task (step 1 above). A node is **built** when such a commit is on the endeavor branch, which in this flow means it passed review. It's **stale** when its Answer changed after that commit.
- **When building shows an Answer is wrong**, the build session doesn't improvise: it opens a Dialogue on that node (making it reopened) and pauses until the Answer is updated.

### Dependencies

**Agents decide dependencies; B-aide enforces them.** Recognizing that Refunds needs the Ledger is a judgment call, made in Refunds' Dialogue (by the session or by you). The result is a line in the node's body:

```markdown
## Refunds {#checkout.4f1a2.b7d05}
Partial and full refunds against captured payments.
Depends on: [Ledger](checkout.e81d4.31af0)
```

Everything after that is mechanical. On **Plan build** for an endeavor:

1. Collect every `Depends on:` line in its subtree.
2. Drop the ones pointing inside the subtree; those only affect build order, which the scoping session sets and code checks.
3. Each one pointing outside the subtree must be **solved** for Plan build to be available. Otherwise the UI says why, for example "Blocked: Ledger is discussing."
4. A task that builds a node runs only once each of that node's dependencies is **built**. Until then it waits.

Sessions never write `Depends on:` lines themselves: they pass the IDs as a `depends_on` parameter (on `finalize_answer` and the child tools), and code checks each ID exists and writes the lines in one format. The validator rejects cycles, including a node depending on its own ancestor. Depending on a sectioned endeavor means depending on its whole subtree.

**Across root endeavors** (rare; mostly when two roots must happen in sequence): a node in another root endeavor counts as **built** only once that root has been signed off into `complete`. The waiting task then picks it up when `complete` is merged into its endeavor branch. Endeavor branches are never merged into each other, so no endeavor ever carries code you haven't approved.

## Open

- **Repository size** (noted 2026-11-27). Git keeps every version of every file ever committed, compressed; deleting a file later doesn't shrink the repository. Text costs little, since git stores similar versions as deltas, but each version of a large binary (audio, video, PDFs) adds about its full size. Before projects with media: a default `.gitignore` or Git LFS. History isn't cleared to save space: it's B-aide's working record (the stale check reads `B-aide-Node:` trailers, `history` reads pre-writeup commits, endeavor branches in flight build on `complete`). Whether an export carries history is each publish rule's choice.
- **Operational output.** Design conversation lives in the files, but sessions still produce operational output: permission prompts, errors, "blocked on X", progress while carrying out a Solution. These need a home in B-aide's UI (permission prompts need a real control, not a reply in a file). Decide when we build the UI.
