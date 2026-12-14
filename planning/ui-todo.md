# B-aide UI to-do

Started 2026-11-23 as the UI to design before the sample data came out; revised 2026-12-14 (chunk 13 of [pipeline-build.md](pipeline-build.md)) once the pipeline was built and the samples of the old chain were gone. What's here: views built and **waiting for your review**, what's **still a sample**, and **work left** that the build turned up. The design is in [agents.md](agents.md), [rules.md](rules.md), [language.md](language.md), [settings.md](settings.md) and [conceptual/pipeline.md](conceptual/pipeline.md).

## Work left

Each its own task, none started:

- **API-key connections.** Running agents on an API key (today refused with a message), then the spend caps (`limits.*` are still in the settings model, with no fields) and a per-root cost figure (removed in chunk 13 with the old stats view; Settings > Agents has the real per-pipe figures).
- **Hand edits recorded before a move** (`B-aide-Hand-Edit`, designed 2026-11-27, never built). Today a move that would change a file you edited is refused, naming it. See [language.md](language.md#three-git-moves).
- **A wait on dependencies.** `Depends on:` is information for agents; whether B-aide itself should hold a consolidation back is open ([language.md](language.md#references-and-dependencies)).
- **Loading a rule's `tools:`** (MCP servers) into the sessions of the pipes it's on ([rules.md](rules.md#tools)).
- **The second notification cause:** the last pipe after Sign-off landing ("Shipped"). Only "something new waits on you" notifies today.
- **The sidebar's slow first load,** and the slow API generally: on a scratch home with several projects, a project's endeavors list, `/api/pipeline` and `/api/pipelines` each take 3–6 s on Windows (git spawns).
- **The setup command never re-runs** in a worktree when a run changes the manifest or lockfile; it runs only when the worktree is made.
- **B-aide downloading its own git** when none is installed.
- **Running one pipe for real from the plumber,** to try a prompt (parked).
- **Design your own pipeline with the user,** from the hard-coded chain's git history ([pipeline-build.md](pipeline-build.md#after-the-build)).

**Seen and not reproduced:** a reply typed on a card was lost when a suggestion's Dismiss re-rendered it (chunk 9). Tried again in chunk 13 on a scratch copy: the text stayed. Watch for it.

**Data left over from testing:** the `chunk3` scratch project's Test pipeline has Review saved after Sign-off, from the bug (fixed in chunk 13) that put an added pipe after Sign-off. Drag it into place or take it off.

## Still samples

Marked `TEMPORARY` in the code:

- **The terminal panel** runs scripted commands (`src/components/terminal/terminal-store.ts`); see [Terminal panel](#terminal-panel).
- **Accounts:** an API key is only checked for shape and dropped; running sessions per connection always read 0 (`accounts-section.tsx`).
- **GitHub sign-in and each repo's git identity** in Settings > Git (`system-sections.tsx`).
- **The notification sound:** the chosen file isn't copied into `~/.b-aide/sounds/` (`src/lib/notification-sound.ts`).

## Notifications

Built 2026-11-23, revised 2026-11-25, wired to real runs 2026-12-08. **Needs your review.** It's `src/components/notifications/notifications.tsx`, with the card as `Endeavor mode="notification"`; what fires them is `src/lib/waiting-notifications.tsx`.

- **One cause:** something new waits on you in any root: a run's question, an offer, a Start asked for, a failed run. What already waits when the app opens doesn't notify, and a node whose waits all clear leaves the tray. The card's icon says what it waits for (Start, Accept, reply, Retry). The second cause, "Shipped", isn't built ([Work left](#work-left)).
- **The card** is the endeavor card with a 1px trim border in place of the progress border and an X at its right. It keeps the header gradient, with a muted breadcrumb above the title (project › root › … › parent, cut from the left when long). Clicking anywhere else opens the node.
- **The tray** sits bottom right. Newest is in front, and three show as a stack, each one behind peeking out 12px and 5% smaller. Any more wait hidden, and a card's 20 seconds only start once it's among the three. Hovering spreads every card into a column, with **Clear all** and **View history** under it.
- **History:** every notification this run of the app, newest first, with how long ago, in memory only. It takes over the side pane under a header with **Clear history** and an X. Clicking an entry opens that node and the history stays open. On a page with no side pane the page gives way to an empty `main-side` layout with the history in its side pane. **Ctrl+H** opens and closes it; Escape closes it, and the tray hides while it's open.
- **Calls made:** hovering the tray, the window being hidden, or the history being open pauses every card's 20 seconds. If the node is already open and B-aide is focused, there's no card and no Windows notification; the sound still plays and it goes into the history. A Windows notification shows only when B-aide isn't focused (body: the breadcrumb, then the summary; clicking it opens the node; not yet tried in the Electron build). A node notified again replaces its card. `dismiss(id)` takes a card out once the node stops waiting.
- **Open:** should a history entry show that its node has since been handled?

## The pipeline strip and the approval view

Built 2026-12-08 (chunk 4), **needs your review cold**: look at it in the app before reading the rest. If it isn't clear on its own, the design in [pipeline.md](conceptual/pipeline.md#where-a-node-is) gets reworked rather than explained.

- **Minimal (your calls, 2026-12-09):** no tiles, no pill and no sidebar dot. A card says its step and next action, "Check | Reply" (`src/components/endeavor/pipeline-strip.tsx`); hovering lists every step, one per line ("Dialogue | Complete", "Sign-off | Unreached"). **Four colours** for the step, the card's outline and the tree map's chip: red when the next action is yours (Reply, Accept, Start, Retry), yellow while it carries on without you (Running, Paused, Stale), green Complete, grey Unreached. The child count and the map's green lines count a node once it and everything under it is complete. The header's gradient takes the colour of the pipe the step is on.
- **The hero animation:** the work pane stays mounted within a root and draws the next node's card from what it already knows while it loads.
- **Actions** in generic words: **Start <pipe>** (red where your Start is asked for, muted where it would reopen an approved unit), Stop, Retry. The message box replies, declines, or starts the earliest pipe your press works for.
- **The approval view** (`approval-view.tsx`) sits in the card's body while a run waits for your Accept: the agent's summary, **What lands** (the diff against the tip when offered), **Since <pipe>'s last accepted**, the pipe version, then **Accept <pipe>** and **Decline**. A root keeps all its nodes in one file, so both diffs show that file, other nodes' changes included.

## Run states on the card

Built 2026-12-03 for the old chain, carried to pipes. **Needs your review.** Views in `src/components/endeavor/run-states.tsx`, the map header's chip in `endeavor-map-header.tsx`.

- **Failed** (turn limit, or a crash or full context after its automatic retry): red outline; the body says what happened over the last lines of output, with **Retry**. It notifies like anything else waiting on you.
- **Paused on the usage limit:** still going, so yellow; "Paused on the usage limit, resumes 3:40 PM". The limit is account-wide, so the map header shows it once too, "Usage limit · resumes 3:40 PM", with how many runs are paused on hover. Each comes back by itself.
- A run's rule steps (running, with Stop) are in [Mechanical rules](#mechanical-rules-and-mechanical-pipes-on-the-card).

## Mechanical rules and mechanical pipes on the card

Built 2026-12-09 (chunk 5), **needs your review**. The words were your call (Continue / Retry); the rest is a first cut.

- **A confirm step** reads "Ship | Continue" in red, on a mechanical pipe and at an agent pipe's exit alike. **Continue / Abort**; Abort asks first. The message box says "Continue or Abort the step first".
- **A failed step** of a mechanical pipe reads "Ship | Retry", with **Retry step / Skip step / Abort**, its output's last lines and the whole output's path in the body.
- **Aborted** reads "Ship | Start", with **Start Ship**: only your press runs it again, from the top.
- **The body** shows the run's rules, each with its steps (`RuleSteps` in `src/components/endeavor/rule-steps.tsx`): done, running with Stop, waiting at a confirm, failed with its output, skipped struck through, rules left out by `paths:` listed under them. At an agent pipe's exit it shows only while a confirm waits; otherwise failures are the agent's, in its conversation.
- **Escalation:** at `escalateAfter`, B-aide writes a turn (which rule, how often, its output) and the agent explains what it tried; the card reads "Dialogue | Reply", and the action row adds **Override <rule>** (a `<dialog>` asking why), **Change <rule>** and **Change <pipe> pipe**.
- **A pipe whose file has errors** won't start: a press shows the errors under the card; an automatic start that fails leaves the run failed with them, and Retry tries again.

## A consolidated unit on its top node's card

Built 2026-12-09 (chunk 6), **needs your review**. Where it lives was your call (a unit belongs to the node it was started on); the look is a first cut.

- **Start Scope** sits in the action row of the topmost node a sub-tree pipe can start at, red. Every covered node reads "Scope | Running", then "Scope | Accept".
- **The top node's card holds the unit's runs:** the conversation, the message box, the approval view, a rule's steps, Stop and Retry. An artifact pipe's run on the same unit is on the same card.
- **The artifact** (`<id>.scope.md`) shows in the body under the node's own text, headed by the pipe's name, with "not landed yet" while it's only in the unit's worktree.
- **A covered node's card** reads its own step and adds "Build running: the run is on [Notes app]’s card", linking there.

## Concerns on the card

Built 2026-12-10 (chunk 7), **needs your review**. Where the marks go was your call (a line in the body); the wording is a first cut.

- **The thrower's nodes** read "Build | Paused" (yellow) with "Build paused on [Storage]", linking to the node the concern waits on. The message box refuses a message: the thrower resumes on its own.
- **The target node** reads as usual and adds "Holding up Build: [Notes app]", until it approves.
- **A redo** starts by itself and never rings Start. An unchanged redo passes on with no Accept; a changed one waits for Accept with the diff against what you accepted before.
- **Decline on a pipe with no agent** (a mechanical pipe approved by you, Sign-off) opens a `<dialog>` (`send-back-dialog.tsx`): "Send back to [earlier pipe ▾]", the unit's nodes as optional ticks, your words, **Send back**.

## Sign-off, the picker and Mark done

Built 2026-12-10 (chunk 8), **needs your review**. The report's sections were your call (generic, for any work); their wording and order are a first cut. Replaces the old chain's sign-off page and publish steps.

- **Sign-off's report** (`src/components/endeavor/sign-off.tsx`) is the root's card body while Sign-off prepares, fixes or waits. A line says where it stands. Then four collapsed sections: **What Sign off does** (the merge, with its commits; each pipe after it and its steps; in yellow what else on `complete` would go out with it), **The tree**, **What each pipe did** (every approval with its manifest; fixes and overrides flagged), **Changes** (against `complete`, `b-aide/` apart). Last, never hidden: Sign-off's checks as they ran, and what merging `complete` in brought.
- **The card's actions:** ready, **Sign off** (red) and **Decline**; escalated, **Override <rule>** and **Decline**; preparing, Stop, or Continue / Abort at a confirm. The message box says "Sign-off has no agent to read your words: Sign off, or Decline".
- **After the merge** the card keeps its strip (Publish | Continue at a confirm) and reads "Shipped" once the last pipe lands. An aborted pipe after the merge offers **Start <pipe>** and **Mark <pipe> done** (muted, asks first).
- **The picker** on New endeavor: see [Folders and a new root](#folders-and-a-new-root).
- **Seen while testing:** the "also goes out with it" line lists every commit on `complete` the first time a pipe runs on a project, which can be long; after the merge the card's body loses a consolidation's artifact (not read from `complete` yet).

## The Rules tab and the legislator

Built 2026-12-10 (chunk 9), **needs your review.**

- **The Rules tab:** one page per project and **Yours**. Each lists the rules being drafted, the rules on pipes (each card with its kind and the pipes it's on), then **Unattached**.
- **The rule page** (`rule-form-page.tsx`): the form beside the legislator. A **Kind** toggle (Agentic: Instructions and Tools; Mechanical: Steps, run or confirm, and Paths), the folder's other files, collapsed and editable, and a read-only line naming the pipes it's on. Changed fields get a bar, and a collapsed section shows before and after. The checks sit beside Save. **Delete rule** asks first and becomes "Save: delete it" with **Keep it**. Save and Cancel go back to the card that started the change, or to the rule.
- **The legislator's chat** (`legislator-chat.tsx`, shared with the plumber): "Changed: …" under each reply; **Stop** while it works; **Retry** after a failure; B-aide's notes as muted lines. Replies render as Markdown since chunk 13 (not yet seen live).
- **On the card:** **Change <rule>** beside Override on an escalated run, and a box per suggestion with the proposal, **Accept** and **Dismiss**.
- **Open:** where a rule's failures and declined suggestions show (a per-rule log, likely on the rule's page); whether a suggestion should notify you.

## The Pipelines tab

Built 2026-12-10 (chunk 10), **needs your review.** Where it lives, what the row does and the What happens if cases were your calls; look and wording are a first cut.

- **The row** (`src/pages/pipelines/pipeline-page.tsx`): one card per pipe with its number, name, **×** and the three dropdowns; Sign-off's card is shaded and has neither. A dashed last card holds **Add a pipe** (added before Sign-off since chunk 13) and is a drop target for the end. Errors show live under the row; Save stays off until they're fixed.
- **Save** commits `Pipeline: change|rename <id>`. A refusal shows beside Save, with **Reload** when the file changed on `complete`. Leaving with unsaved edits asks first. **Make default** and **Delete pipeline** each commit at once.
- **What happens if:** a `<select>` of cases and a table (Step, Pipe, What happens, On, Stops counting, Waits on you), walking the row as edited.
- **Not seen live:** a real mouse drag (the browser pane can't fire native drag events; please try one by hand), the leave-with-unsaved-edits prompt, a rename-only Save.
- **Open:** whether the row should wrap (it does) or scroll sideways; the table is long.

## The Pipes tab, a pipe's page and the plumber

Built 2026-12-10 (chunk 11), **needs your review**.

- **The list** (`pipes-page.tsx`): one card per pipe with its icon, colour, name and kind; Sign-off last, "built in". **New pipe** in the sidebar.
- **A pipe's page** (`pipe-page.tsx`): the form beside the plumber. Name with the ID under it; kind as a toggle on a new pipe; colour and icon (searching Lucide from the CDN; offline it says so); base prompt, built-in tools, model, effort and the three turn numbers; then **Project rules** and **Yours** as tick lists. **Delete pipe** opens a dialog that first checks what uses it.
- **Sign-off's page** has its rules, model, effort, turns and looks, and no plumber.
- **The plumber** drafts in the form as it goes; it can't tick rules or set looks (yours).
- **Change <pipe> pipe** on an escalated card opens the page with the case; Save restarts that run fresh and writes the commit and diff into its conversation.
- **Settings > Agents:** real figures from `usage.jsonl` on the legislator and plumber cards; below them each project's pipes, one read-only card each, with "Edit on its page".
- **Open:** saves and Delete take several seconds on Windows.

## Your library

Built 2026-12-13 (chunk 12), **needs your review**. To try it: open a pipe on **Pipes**, press **Save to my library**; then **Pipes > Yours**, pick another project and **Add to project**.

- **The bar** at the top of a project's pipe or pipeline (`library-bar.tsx`): where it came from, in orange when your library is newer or it changed here; **Update from library** and **Save to my library**. On a library page, a project picker and **Add to project**.
- **The copy dialog** (`copy-dialog.tsx`): the diffs on top, two-sided when both could have changed; then one row per pipeline, pipe and rule; a clash has Use the project's / Replace it / Copy in as <id>.
- **Yours** on Pipes and Pipelines; **New pipeline** in the Pipelines sidebar; New endeavor's picker lists your library's pipelines; **Settings > Your library**: the remote and Sync.
- **Open:** the dialog is long for a whole pipeline (collapse the "the same" rows?); diff blocks scroll sideways rather than wrap; saves and copies take several seconds on Windows.

## Folders and a new root

Built 2026-12-03, the picker reworked 2026-12-10. **Needs your review.** Design in [language.md](language.md#folders). The layout lives on `b-aide/_layout`, drafts in this machine's state (`src/pages/endeavors/project-store.ts`).

- **Drag and drop on any `InnerNav`** (`src/components/nav/nav-drag.tsx`; `NavMove`, `resolveNavDrop`, `applyNavMove` in `@ui`). Opt-in: a nav drags only when given `onMove`, and only items with an `id`. Drops go before or after a row, into a node (its middle half), or to the end of the top level. Native drag events, no library.
- **Nav items** have `id`, `active`, `rename` (double-click; Enter or leaving saves, Escape cancels) and, on a node, `onClick` beside its toggle.
- **+ Folder / + Endeavor** sit above All Projects and put what they make in the selected folder, or the top level. + Endeavor waits until the project has loaded.
- **A new root** (`new-endeavor.tsx`) is a draft until its first message: **Title** and **Pipeline** side by side (the default preselected and marked; one with errors disabled; your library's pipelines in their own group), then the message box. Send stays blocked, keeping what you typed, until both are set. Sending creates the root and starts its pipeline's first pipe.
- **The sidebar** shows roots by title with no status, drafts with a pencil, folders with a folder icon.
- **Deleting:** hovering a folder or a draft shows an X, which asks first. A folder's contents move up to its parent. Roots have no X.
- **Open:** drag and drop has no keyboard path (a TODO in `nav-drag.tsx`: Alt+arrows through the same `onMove`); scrolling while dragging in a long sidebar isn't tried.

## Settings

Built over chunks 1–13. **Needs your review** where it's new.

- **Setup** is a column of Settings sections: **1. Projects**, **2. Accounts**, **3. Git** (optional). The add-a-project flow (`projects-section.tsx`) is shared with Settings: folder, the checks (with **Check again**), then **Complete branch**, **Setup command** (suggested from the lockfiles, with **Use the suggested command** after an edit), the env files found, and **Set up**, which commits `Instantiate B-aide` (only `b-aide/README.md`, plus `settings.json` for an edited command). Once set up, an edited setup command is a draft with **Commit** and **Discard**.
- **Agents:** see the Pipes tab entry above. Coming back is a card of its own (`warmMinutes`, `smallTokens`, with each agent's returns and missed caches flagged).
- **Limits** (rewritten in chunk 13): your subscription only. The last usage-limit reading from a run, as a meter ("83% of the limit used · resets Mon 12:48 PM", "As of the last run, 12 minutes ago · five hour window"), or "No reading yet". The sample spend figures and the spend-cap fields are gone until API keys ([Work left](#work-left)).
- **Agent prompts:** the legislator's, plumber's, pipe and Sign-off prompts, editable.
- **Open:** an Accounts section on Setup stays the whole section (decided 2026-12-03).

## Pane layout

`src/components/pane-layout/pane-layout.tsx`. `PaneLayout` takes `left` and `right` and a mode:

- **`main-side`:** two thirds and one third. Anything can take over the side pane with `useSidePane().show({ id, title, actions, content })`, under a header with its title, actions and an X.
- **`two-pane`:** halves, for a coming editor or artifact viewer beside a node.

Both stack below `lg`.

## Terminal panel

Built 2026-12-03, **needs your review**, and **still a sample** (`src/components/terminal/`).

- **A bottom panel on every page,** VS Code style. **Ctrl+`** or dragging up from the window's bottom edge opens it; drag its top edge to resize, below 80px to close. Terminals keep running while it's hidden.
- **No buttons to open one:** it lands in the worktree of what you're looking at: the open root's worktree (with its `$PORT`), or the project folder on Rules and Settings. It reuses a terminal already there; **+** starts another.
- **Tabs, one per terminal,** named for the worktree. One you haven't typed in shows in italics and closes when you leave its page.
- **Rendering:** scripted for now (`pnpm dev`, `git status`, `git log`, `ls`, `clear`). The real one will run a shell through node-pty and draw it with xterm.js.
- **Open:** a consolidated unit's own worktree isn't offered (always the root's); what happens to a terminal when B-aide removes its worktree (a unit landed, a root signed off); links in output opening in the browser.

## Docs and code that disagree

- Nothing known after chunk 13's rewrite of agents.md, language.md and rules.md. Where the code falls short of the design, the docs say **not built** (hand edits, a rule's `tools:`, B-aide's own git, the setup command re-running).
