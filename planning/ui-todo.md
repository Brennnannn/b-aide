# B-aide UI to-do

Draft, 2026-11-23. The UI still to design before the dummy data comes out and the logic goes in. Gathered from [agents.md](agents.md), [rules.md](rules.md), [language.md](language.md) and [settings.md](settings.md), checked against what's built.

**Order:** 1 to 5 first, because they shape the endeavor state types the logic will produce. Done as of 2026-12-03 (5b was dropped, see item 5). The rest can be filled in while the logic is built.

## 0. Notifications

Built 2026-11-23, reviewed and revised 2026-11-25. It's in `src/components/notifications/notifications.tsx`, with the card as `Endeavor mode="notification"`. Sample data (temporary, `src/lib/sample-notifications.ts`): the history starts with six entries from 3 minutes to a day old, and three cards arrive a moment after the app opens. Settings > Notifications > **Send test notifications** sends five more.

- **Two causes:** a node moving to awaiting action, and a publish procedure finishing ("Shipped", decided 2026-11-27). A card leaves the tray once it's dismissed, clicked through, or its 20 seconds run out.
- **The card** is the endeavor card with a 1px trim border in place of the progress border, and an X where the status pill goes. It keeps the stage-coloured gradient, with the stage's icon beside the title and a muted breadcrumb above it (project › root › … › parent, cut from the left when long). Clicking anywhere else opens the node.
- **The tray** sits bottom right. Newest is in front, and three show as a stack, each one behind peeking out 12px and 5% smaller. Any more wait hidden, and a card's 20 seconds only start once it's among the three, so every card gets a visible moment. Hovering spreads every card into a column, with **Clear all** and **View history** under it.
- **History:** every notification this run of the app, newest first, with how long ago. In memory only, so it's empty after a restart. It takes over the side pane (see Pane layout below) in place of the node's children, under a header with **Clear history** and an X that brings the children back. Clicking an entry opens that node and the history stays open. On a page with no side pane (the project list, Settings, Rules), the page gives way to an empty `main-side` layout with the history in its side pane; closing the history leaves both panes empty until you go somewhere else. So there's only one history view. Escape closes it, and the tray hides while it's open.
- **Calls made:**
  - Hovering the tray, the window being hidden, or the history being open pauses every card's 20 seconds.
  - If the node is already open and B-aide is focused, there's no card and no Windows notification; the sound still plays, and it still goes into the history.
  - A Windows notification shows only when B-aide isn't the focused window. Its body is the breadcrumb, then the summary. Clicking it focuses B-aide and opens the node. Not yet tried in the Electron build.
  - A node notified again replaces its card rather than stacking a second one. The history keeps both.
  - `dismiss(id)` takes a card out of the tray once the node stops awaiting (you acted on it elsewhere). It stays in the history.
- **Open:**
  - History is only reachable from the hovered tray, so once every card has gone there's no way in. A second entry point (e.g. a bell in the title bar) comes later.
  - Should a history entry show that its node has since been handled?
- **When the logic lands:** fire `notify` when a node's progress moves to awaiting action, with its breadcrumb, call `dismiss` when it leaves, and remove the sample data and the test button.

## Pane layout

`src/components/pane-layout/pane-layout.tsx`, which replaces `WorkPane`. `PaneLayout` takes `left` and `right` and a mode:

- **`main-side`:** two thirds and one third, e.g. a node and its children. Anything can take over the side pane with `useSidePane().show({ id, title, actions, content })`; it shows under a header with its title, its actions and an X that hands the pane back to `right`. The notification history is the first such takeover.
- **`two-pane`:** halves, for the coming editor / artifact viewer (PDFs, browser, docs, images) beside a node. A takeover doesn't replace a two-pane's right pane. With no `main-side` on screen, the page gives way to an empty one (`PageOrStandalone` in the app shell) until you navigate.

Both stack below `lg`.

## 1. Setup, reworked

Built 2026-11-25, needs your review. Setup is a column of three Settings sections: **1. Projects**, **2. Accounts**, **3. Git** (optional). Continue opens Endeavors once a project is set up and an account is connected.

- **Section shape** (`src/pages/settings/settings-section.tsx`): each section file exports a `SettingsSection` (id, label, icon, description, an optional setup description and optional flag, and its component). `SETTINGS_SECTIONS` and `SETUP_SECTIONS` in `settings-sections.tsx` are the two lists. `sectionNavItems` turns a list into `InnerNav` items and `SettingsSections` renders it, so the nav and the page can't drift. Every component gets `surface: 'settings' | 'setup'` and decides what of itself to show on Setup. `SettingsForm` (the form and auto-save) is shared too, so Setup edits the same settings.
- **One add-a-project flow** (`sections/projects-section.tsx`), on both surfaces: folder, then the three checks (all passing collapses to one line; a failure says what to do, with **Check again**). Once they pass, it shows **Complete branch** (local branches, defaulting to the checked-out one), **Setup command** (blank uses the suggestion; it says which lockfile suggested it, and **Use the suggested command** after an edit), the env files found, and **Set up** with the files it will commit. Settings adds Display name and Ignored paths. "Default branch" is gone, replaced by Complete branch. Older saves are migrated.
- **Real, read-only data:** `GET /api/project/inspect` (`server/project-inspect.ts`) runs git for branches, lockfiles, ignored `.env*` files, the checks, and whether `b-aide/README.md` is already on the complete branch.
- **Set up is a sample:** it registers the folder with B-aide (`PUT /api/project`) but doesn't write the `Instantiate B-aide` commit yet. It remembers what it "set up" until the app reloads.

**Open:**
- **How an edited setup command saves.** Every other field saves as you type, but this one becomes a commit of `b-aide/settings.json` on the complete branch once the project is set up. For now it saves like the rest, and only to B-aide's settings.
- Accounts on Setup is the whole section (the Connect pane and the list). It could be just the Connect pane.

## 2. Sign-off page

Built 2026-11-25, needs your review. [agents.md](agents.md#publish-the-sign-off-page). It's the body of the root endeavor's full card (`src/components/endeavor/sign-off.tsx`), so it works like every other stage: **Sign off** is the card's action (left out while it's unavailable), and the message box is **Request fix**, since that's you describing what's wrong in your own words. To try it: open the root (Checkout) and pick a **Sign-off** situation from the sample picker: ready, ship later (to remove, see below), preparing, overridden failure, fix task running. Sample data is in `src/pages/endeavors/sample-sign-off.ts`.

Top to bottom:

1. **What pressing does:** the root's summary, why Sign off is unavailable when it is (one line with a spinner), then the procedure as one numbered list (revised 2026-11-26), collapsed under "Sign off publishes as Feature · <description>": **Merge into complete** first, marked as B-aide's, then the kind's steps (`run` steps as commands, `confirm` steps as "Confirm: …"). (The Ship later variant, just the merge, goes: Ship later was dropped 2026-12-03.) **Also ships** in amber.
2. **Worth reviewing** (collapsed, only when something's flagged; revised 2026-11-27): one row per flagged task with its subject, ID and a link to its Dialogue, and why: edits outside its files, an escalation and its outcome, or a fix task (with a wrench).
3. **Completed Plans** (collapsed): the design tree indented, each node linking to its page (and so its Answer and its Dialogue), then the `b-aide/` changes.
4. **Deliverables** (collapsed): one row per file with +/−, each opening its diff. The per-task diffs are gone.
5. **Checks** (last, never collapsed): all passing is one line. Otherwise there's a row per rule with its status and time; a failure names the fix task it became, and an overridden one shows where it was granted, the reason, its output and **Fix instead**. Under them, one muted line: "Checked with tangential changes: …", the sign-offs and rule changes that came in from complete, with their commits.

Everything starts collapsed except the summary, the publishes-as line and the checks (decided 2026-11-27). The status pill says **Sign off** (a root-only stage in publish's colour) while it's ready or preparing; a running fix task shows Building. Diff lines keep their tint when scrolled sideways.

## 3. Rule-change page

Built 2026-12-03, needs your review. It's the rule's own page in the Rules tab (`src/pages/rules/rule-form-page.tsx`): the form in two thirds, the legislator (`legislator-chat.tsx`) in the last third. Sample data is in `src/pages/rules/sample-rule-changes.ts`, with a scripted legislator. To try it: Review › color-tokens (an escalation, one turn in) or typecheck (fails on the current code); any agentic rule, or **Create New**, to watch an edit land.

- **Both edit.** The legislator's edits land on the form as it makes them, and each changed field flashes. The form and Save lock while it works. Your edits since its last turn show as "You edited: …" above your next message.
- **Nothing starts on open.** Your first message starts the session. One session per rule.
- **What changed, by code:** "Changed: …" under each reply; a bar beside every field that differs from the version in effect; a collapsed "Changed from the version in effect" section with before and after.
- **Tests** are reported in the legislator's replies. An alert beside Save says when a review command's steps or files changed after its last run, and another when the check fails on the current code.
- **Save / Cancel** are Accept / Discard, returning to `?from=` when given. Leaving without saving discards.
- **Files:** a rule's scripts show under its steps, collapsed, editable.
- **Rule cards** get an "Open change" badge.
- `Alert` is new in `@ui`.

**Not built:** a Stop control for a long `try_rule` run, and Retry after a failed run. Both are designed in agents.md and left out for now.

## 4. Run states on the endeavor card

Built 2026-12-03, needs your review. Pick a **Building** situation from the sample picker on any node: running checks, paused (usage limit), failed (turn limit). Types in `shared/api-types.ts` (`RunHalt`, `RunFailure`, `CheckRun`), views in `src/components/endeavor/run-states.tsx`.

- **Failed** (turn limit, or a crash or full context after its automatic retry): `halt: 'failed'`, not acting, so a red outline and a warning sign in the pill. The body says what happened ("Build failed: it reached its 100-turn limit partway through task 1") over the last lines of output, and **Retry** is the action. It's awaiting action, so it notifies like any other.
- **Paused on the usage limit:** `halt: 'paused'`, still acting, so the outline stays yellow (nothing waits on you) and a clock replaces the pill's spinner. The run line leads with "Paused on the usage limit, resumes 3:40 PM". The limit is account-wide, so the map header shows it once too, as a chip under the node count: "Usage limit · resumes 3:40 PM", with how many runs are paused on hover.
- **Running checks:** the review commands at a task's `submit`, one row each with its status and time. A running one counts up and has **Stop**, which fails that rule with its output so far; a failed one shows its output.
- **Queued:** gone. `limits.maxConcurrentSessions` was removed 2026-12-03, so nothing waits for a slot; add a limit back if parallel runs turn out to burn usage too fast.

**Open:** sign-off's own check list (preparing) has no Stop yet; it could use `CheckRunsView`.

## 5. Publish steps

Built 2026-12-03, needs your review. Open the root (Checkout) and pick a **Publishing** or **Signed off** situation, or **Shipped**, from the sample picker. Types in `shared/api-types.ts` (`Procedure`, `ProcedureStep`, `PublishPlace`), the view in `src/components/endeavor/procedure.tsx`, samples in `src/pages/endeavors/sample-procedure.ts`.

- **The body** replaces the sign-off page once Sign off is pressed: what it runs ("Signed off, publishing as Feature", the rule's description), the start commit, steps done, and what finishing ships. Then the steps in order, the merge first and marked as B-aide's.
- **Steps:** a running `run` step counts up with **Stop**; a waiting `confirm` has a hand and a note that nothing is locked while it waits; a failed step shows why (exit code, or "complete moved while this step ran"), its last lines and **Full output**; a skipped one is struck through; after an abort, the steps never reached say "not run".
- **Actions** are the card's: **Continue** / **Abort** at a confirm, **Retry step** / **Skip step** / **Abort** after a failure, none while a step runs (Stop is on its row). There's no message box after Sign off: nobody to write to. The card drops its footer when it has nothing in it.
- **Pills,** by `activity.publish`: Publishing (spinner, yellow), Confirm step N (hand, red), Stopped at step N (warning, red), Aborted (red: it still needs publishing), Shipped (green check). The Ship later pill (green) goes, see below. `signed-off` and `shipped` are new node states, the root's two endings.
- **Shipped:** one line saying when, and that the root has moved to Complete.

**Decided 2026-12-03: publish is the endeavor's, one flow with Sign off** ([agents.md](agents.md#publish)). One root, one sign-off, one procedure. Ship later and the project's Publish control (was 5b) are gone; what's on `complete` and not yet shipped (rule changes, your own commits, an aborted root) rides along with the next procedure, named by the sign-off page's **also ships** line. **To change in code:**
- Drop the Ship later variants: the `ship-later` place in `PublishPlace` and its pill label and progress case (`status-pill.tsx`), `kind: null` on `Procedure` and its branch in `procedure.tsx`, `procedureShipLater`, `signOffShipLater` and their samples, and `publish: null` on `SignOff` with its Ship later branch in `sign-off.tsx`.
- `startedBy: 'publish'` becomes the start of a **Publish again** run (from `complete`'s tip, no merge step).
- Aborted gets **Publish again** and **Mark shipped** as its card's actions, and a line on what Publish again would also carry.
- The sign-off sample's **also ships** gains a rule change and a hand commit, not only endeavors.

**Open:** Abort and Skip step act at once. Either could ask first, since an abort can't be undone and a skipped step may be one a later step relies on.

## 6. Build plan detail

The plan's **Approach**, then each task with its nodes, files and `after` order, and the Versions block with your feedback rounds and the session's response. The sample only lists task titles.

## 7. `suggest_rule` in the review log

A suggestion from a review session with **Accept** (starts the legislator) and **Dismiss** (logged as declined).

## 8. Creating a root endeavor

No "new endeavor" flow exists yet. It's where the **Publish kind** is picked (one of the project's publish rules), editable on the root until sign-off.

## 9. Usage view and endeavor stats

[agents.md](agents.md#measuring-and-tuning). One row per agent, each setting beside its evidence (turns against the limit, cost, coming-back paths, cache hits), with flagged settings and editing in place. Each endeavor gets cost by agent and by task. Settings > Limits only has placeholder figures.

## 10. Terminal panel

Follow-up, noted 2026-11-27; to design. A VS Code-style terminal that pulls up inside B-aide, opened in a worktree (the endeavor's from the sign-off page, a task's from its card), so you can run the app or anything else before signing off. It replaces the "Try it" button idea (a project start command); see agents.md, the sign-off page's "Not yet".

## Docs and code that disagree

- **The setup route.** The README says setup happens at `/settings`; the code and language.md use `/setup`.
