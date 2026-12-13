# B-aide UI to-do

Draft, 2026-11-23. The UI still to design before the dummy data comes out and the logic goes in. Gathered from [agents.md](agents.md), [rules.md](rules.md), [language.md](language.md) and [settings.md](settings.md), checked against what's built.

**Order:** 1 to 5 first, because they shape the endeavor state types the logic will produce. Done as of 2026-12-03 (5b was dropped, see item 5), and items 6 and 8 too. The rest can be filled in while the logic is built.

## 0. Notifications

Built 2026-11-23, reviewed and revised 2026-11-25. It's in `src/components/notifications/notifications.tsx`, with the card as `Endeavor mode="notification"`. Since 2026-12-08 they fire from real runs when something waits on you (see the pipeline strip below); the sample data and the test button are gone, and the card's icon says what it waits for (Start, Accept, reply, Retry).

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
  - **Ctrl+H opens the history** (decided 2026-12-03; a keybind in Settings > Keybinds), and closes it when it's open, so it's reachable after every card has gone. View history in the hovered tray still works.
  - Should a history entry show that its node has since been handled?
- **Wired 2026-12-08** to "waiting on you" from each root's pill. The second cause, a publish finishing, waits for chunk 8.

## The pipeline strip, the pill and the approval view

Built 2026-12-08 (chunk 4 of [pipeline-build.md](pipeline-build.md)), **needs your review cold**: look at it in the app before reading the rest of this section. If it isn't clear on its own, the design in [pipeline.md](conceptual/pipeline.md#where-a-node-is) gets reworked rather than explained.

- **Reviewed 2026-12-09, made minimal (your calls):** no tiles, no pill and no sidebar dot. A card says its step and next action, "Check | Reply", red while the action is yours (`src/components/endeavor/pipeline-strip.tsx`); hovering lists every step, one per line ("Dialogue | Complete", "Sign-off | Unreached"). The pill is still worked out server-side, for notifications only. **Four colours** (decided 2026-12-09) for the step, the card's outline and the tree map's chip: red when the next action is yours (Reply, Accept, Start, Retry; a failed run is Retry), yellow while it carries on without you (Running, Paused, Stale), green Complete, grey Unreached. The outline is the node's own step; the child count and the map's green lines count a node once it and everything under it is complete. Since chunk 11 (2026-12-10) the header's gradient takes the colour of the pipe the step is on, and grey for a pipe without one.
- **The hero animation** works again: the work pane stays mounted within a root and draws the next node's card from what it already knows while it loads (it had been lost when the pane moved to real data).
- **Actions** in generic words: **Start <pipe>** (red where your Start is asked for, muted where your press would reopen an approved unit), Stop, Retry. The message box replies, declines, or starts the earliest pipe your press works for, as before.
- **The approval view** (`src/components/endeavor/approval-view.tsx`) sits in the card's body while a run waits for your Accept: the agent's summary, **What lands** (the commit's diff against the branch's tip when it was offered), **Since <pipe>'s last accepted** (the same files against its previous approval of the unit), then **Accept <pipe>** and **Decline**. Decline puts you in the message box, whose words go to the agent. A root keeps all its nodes in one file, so both diffs show that file, other nodes' changes included.
- **Notifications** fire when something new waits on you in any root (`src/lib/waiting-notifications.tsx`): a run's question, an offer, a Start asked for, a failed run. What already waits when the app opens doesn't notify, and a node whose waits all clear leaves the tray. The samples and Settings' test button are gone.

## Mechanical rules and mechanical pipes on the card

Built 2026-12-09 (chunk 5 of [pipeline-build.md](pipeline-build.md)), **needs your review**. The words were your call (Continue / Retry, 2026-12-09); the rest is a first cut.

- **A confirm step** reads "Ship | Continue" in red, on a mechanical pipe and at an agent pipe's exit alike ("Check | Continue"). The actions are **Continue / Abort**; Abort asks first. The message box says "Continue or Abort the step first".
- **A failed step** of a mechanical pipe reads "Ship | Retry" in red, with **Retry step / Skip step / Abort**. Its output's last lines and the whole output's path are in the body.
- **Aborted** reads "Ship | Start" in red, with **Start Ship**, even though Ship starts automatically: only your press runs it again, from the top.
- **The body** shows the run's rules, each with its steps (`RuleSteps` in `src/components/endeavor/procedure.tsx`, reusing the publish procedure's step rows): done, running with Stop, waiting at a confirm with its text, failed with its output, skipped struck through, rules left out by `paths:` listed under them. At an agent pipe's exit it shows only while a confirm waits; otherwise failures are the agent's to fix, in its conversation.
- **Escalation:** when a rule failing at an agent pipe's exit reaches `escalateAfter`, B-aide writes a turn in the conversation (which rule, how often, its output) and the agent explains what it tried; the card reads "Dialogue | Reply". The action row adds **Override <rule>**, which opens a native `<dialog>` asking why (`src/components/endeavor/override-dialog.tsx`). Your reason goes into the conversation and onto the approval as `B-aide-Override: <rule> (<reason>)`.
- **A pipe whose file has errors** (an unknown `kind:`, say) won't start: a press shows the file's errors under the card; an automatic start that fails leaves the run failed with the errors in its body, and Retry tries again.
- **To try it:** on a scratch project, add a mechanical rule to an agent pipe's `rules:` on `complete` (one whose `run:` exits 1), and a mechanical pipe (`kind: mechanical`, `rules: [...]`) to the root's pipeline snapshot after an artifact pipe. Then offer from the agent pipe (three failures escalate), and let the mechanical pipe start after a landing.

## A consolidated unit on its top node's card

Built 2026-12-09 (chunk 6 of [pipeline-build.md](pipeline-build.md)), **needs your review**. Where it lives was your call (no page of its own: a unit belongs to the node it was started on); the look is a first cut.

- **Start Scope** sits in the action row of the node where the sub-tree's Start is asked for (the topmost node it can start at), red. Pressing it runs Scope on the whole sub-tree; every covered node reads "Scope | Running", then "Scope | Accept".
- **The top node's card holds the unit's runs**, as it holds any run: the conversation, the message box (Reply, or "Decline Scope: say what to change"), the approval view with **Accept Scope** / Decline, a rule's steps, Stop and Retry. Build's run on the plan is on the same card.
- **The artifact** (`<id>.scope.md`) shows in the body under the node's own text, headed by the pipe's name, with "not landed yet" while it's only in the unit's worktree (written or offered). The card's Markdown now renders headings as bold lines, since an artifact has them.
- **A covered node's card** reads its own step ("Build | Running", then "Build | Complete") and adds one line: "Build running: the run is on [Notes app]’s card", linking there.
- **To try it:** on the scratch project, root notes-app (pipeline Dialogue, Scope, Build, Sign-off). It's at "Build | Complete" now; to see a run again, press **Start Scope** on Notes app (a re-run of an approved unit), or reopen a node's Dialogue and change its Answer, which makes Scope ring again for the stale nodes.

## Concerns on the card

Built 2026-12-10 (chunk 7 of [pipeline-build.md](pipeline-build.md)), **needs your review**. Where the marks go was your call (a line in the body); the wording is a first cut.

- **The thrower's nodes** read "Build | Paused" (yellow) and add a line: "Build paused on [Storage]", linking to the node the concern waits on, plus "; the run is on [Notes app]’s card" on a node other than the one holding the run. The message box says "Build is paused: it carries on by itself", and refuses a message: the thrower resumes on its own once the concern is settled.
- **The target node** reads as usual ("Dialogue | Reply", red) and adds "Holding up Build: [Notes app]", linking to the card holding the paused run. It goes once the target approves, while the pipes in between redo.
- **A redo** (Scope patching its plan for a changed Answer) starts by itself and never rings Start; its card shows it as any run, and the plan's artifact is read from the redo's own worktree while it works. An unchanged plan passes on with no Accept; a changed one waits for **Accept Scope** with the approval view's diff against the plan you accepted before.
- **Decline on a pipe with no agent** (a mechanical pipe approved by you; Sign-off from chunk 8) opens a native `<dialog>` (`src/components/endeavor/send-back-dialog.tsx`): "Send back to [earlier pipe ▾]", the unit's nodes as optional ticks ("none: your words are a fix of its own"), your words, **Send back**. The fix's run shows on the unit's top node's card.
- **To try it:** on the scratch project, notes-app. Reopen a node's Dialogue and agree an Answer that claims something false about another node (Export printing an `author` that Storage records), press **Start Scope** on Notes app, Accept, and let Build throw; or press **Start Ship** on Notes app (its snapshot now has Ship, a mechanical pipe approved by you, after Build) and Decline it.

## Sign-off, the picker and Mark done

Built 2026-12-10 (chunk 8 of [pipeline-build.md](pipeline-build.md)), **needs your review**. The report's sections were your call (generic, for any work); their wording and order are a first cut.

- **Sign-off's report** (`src/components/endeavor/sign-off.tsx`, rewritten) is the root's card body while Sign-off prepares, fixes or waits. A line says where it stands ("A fix is out at Ship: Sign-off prepares again once it has landed"). Then four collapsed sections: **What Sign off does** (the merge, with the commits it's from; then each pipe after it, its steps, and in yellow what else on `complete` would go out with it), **The tree** (each node with its summary, linked), **What each pipe did** (every approval in the endeavor with its manifest; fixes and overrides flagged), **Changes** (against `complete`, `b-aide/` apart, each file a diff). Last, never hidden: Sign-off's checks as they ran (the rule steps view), and "Checked together with what merging complete in brought" with those commits. When Sign-off has an agent, its verdict shows as "Sign-off’s review".
- **The card's actions:** ready, **Sign off** (red) and **Decline** (the send-back dialog); escalated, **Override <rule>** and **Decline** (red); preparing, Stop, or Continue / Abort at a confirm step. The message box says "Sign-off has no agent to read your words: Sign off, or Decline".
- **After the merge** the card keeps its strip (Publish | Continue, red at a confirm step) and reads "Shipped" once the last pipe lands. An aborted pipe after the merge offers **Start <pipe>** and **Mark <pipe> done** (muted, asks first: "None of its steps run…").
- **The picker** on New endeavor: a **Pipeline** `<select>` beside the title, the default preselected and marked "(default)", one with errors shown but disabled ("has errors: …"). A project with no pipeline shows a note and can't create a root.
- **To try it:** on the scratch project, notes-app is shipped; open it to see the strip and the merged history. For the report, make a root with **+ Endeavor** (Pipeline: Test), take it through Dialogue, Scope, Build and Ship; Sign-off starts by itself, fails `changelog` (CHANGELOG.md must name the root), sends the fix to Ship, which passes it to Build; once Build lands and you Accept Ship, Sign-off prepares again and waits for **Sign off**. Publish then asks "Push to origin?". Mark done: Abort Publish at its confirm step, then **Mark Publish done**.
- **Seen while testing:** the "also goes out with it" line lists every commit on `complete` the first time a pipe runs on a project, which can be long; the card's body after the merge loses the Scope plan (the artifact isn't read from `complete` yet).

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
- **How an edited setup command saves** (decided 2026-12-03): before Set up, an edit rides in the Set up commit. Once the project is set up, the field is a draft: editing shows **Commit** (one commit of `b-aide/settings.json` to the complete branch, as you) and **Discard**; clearing it and committing goes back to the suggestion. TEMPORARY: Commit only updates B-aide's saved settings. Not checked in the preview yet (the sample folder isn't a set-up repo).
- Accounts on Setup is the whole section (the Connect pane and the list), and stays that way (decided 2026-12-03): you add one, and more if you want.

## 2. Sign-off page

Built 2026-11-25, needs your review. [agents.md](agents.md#publish-the-sign-off-page). It's the body of the root endeavor's full card (`src/components/endeavor/sign-off.tsx`), so it works like every other stage: **Sign off** is the card's action (left out while it's unavailable), and the message box is **Request fix**, since that's you describing what's wrong in your own words. Its sample situations (ready, preparing, overridden failure, fix task running) were deleted with the sample endeavor. (2026-12-03: the sample endeavor and its picker are deleted, so this view shows again once the stage runs for real.)

Top to bottom:

1. **What pressing does:** the root's summary, why Sign off is unavailable when it is (one line with a spinner), then the procedure as one numbered list (revised 2026-11-26), collapsed under "Sign off publishes as Feature · <description>": **Merge into complete** first, marked as B-aide's, then the kind's steps (`run` steps as commands, `confirm` steps as "Confirm: …"). **Also ships** in amber: everything on `complete` not yet shipped (see item 5).
2. **Worth reviewing** (collapsed, only when something's flagged; revised 2026-11-27): one row per flagged task with its subject, ID and a link to its Dialogue, and why: edits outside its files, an escalation and its outcome, or a fix task (with a wrench).
3. **Completed Plans** (collapsed): the design tree indented, each node linking to its page (and so its Answer and its Dialogue), then the `b-aide/` changes.
4. **Deliverables** (collapsed): one row per file with +/−, each opening its diff. The per-task diffs are gone.
5. **Checks** (last, never collapsed): all passing is one line. Otherwise there's a row per rule with its status and time; a failure names the fix task it became, and an overridden one shows where it was granted, the reason, its output and **Fix instead**. Under them, one muted line: "Checked with tangential changes: …", the sign-offs and rule changes that came in from complete, with their commits.

Everything starts collapsed except the summary, the publishes-as line and the checks (decided 2026-11-27). The status pill says **Sign off** (a root-only stage in publish's colour) while it's ready or preparing; a running fix task shows Building. Diff lines keep their tint when scrolled sideways.

## The Pipelines tab

Built 2026-12-10 (chunk 10 of [pipeline-build.md](pipeline-build.md)), **needs your review.** Where it lives, what the row can do and the What happens if cases were your calls; the look and the wording are a first cut.

- **To try it:** **Pipelines** in the top nav (after Rules; Pipes goes between them in chunk 11) › a project. It opens the default pipeline; the pills beside the project's name switch between its pipelines (the star is the default). Drag a pipe to reorder it, change a dropdown, **Add a pipe** from the ones the project has, **×** to take one off, rename it, then **Save**. Errors show live under the row and turn the pipe's card red; Save stays off until they're fixed. **Make default** and **Delete pipeline** (a `<dialog>`) each commit at once. Then start a root with **+ Endeavor**: it runs the new order, and roots already going keep theirs.
- **The row** (`src/pages/pipelines/pipeline-page.tsx`): one card per pipe with its number, name, **×** and the three dropdowns; Sign-off's card is shaded, says what it does, and has neither. A pipe whose `pipe.md` has errors says "Can't run yet: …" without refusing Save. A dashed last card holds **Add a pipe**, and is a drop target for the end.
- **Save** commits `Pipeline: change|rename <id>` with one line per change. A refusal shows beside Save: the checks, an uncommitted copy of the file in your project folder, or "changed on main since you opened it", with **Reload**. Leaving with unsaved edits asks first.
- **What happens if:** a `<select>` of cases (every pipe approving; each pipe's concern at each earlier one, on node A; you sending Sign-off back to each pipe; each pipe failing) and a table: Step, Pipe, What happens, On, Stops counting (yellow), Waits on you (red). It walks the row as you've edited it, before Save.
- **Open:** whether the row should wrap onto lines (it does now) or scroll sideways; the table is long, since a node pipe on five nodes takes three rows; no empty state beyond a sentence until your library (chunk 12) lets a pipeline join a project.

## The Pipes tab, a pipe's page and the plumber

Built 2026-12-10 (chunk 11 of [pipeline-build.md](pipeline-build.md)), **needs your review**. To try it: run B-aide, open **Pipes** (between Rules and Pipelines), pick a project.

- **The list** (`src/pages/pipes/pipes-page.tsx`): one card per pipe with its icon, colour, name and kind; Sign-off last, "built in". **New pipe** in the sidebar opens a blank page.
- **A pipe's page** (`pipe-page.tsx`): the form in two thirds, the plumber in the last (the legislator's chat, generalised in `legislator-chat.tsx`). Name with the ID under it; kind as a toggle on a new pipe, fixed text after; colour (native picker, "No colour") and icon ("Choose icon" searches Lucide's 1,900 icons by name and tag, from the CDN; offline it says so); base prompt, built-in tools, model, effort and the three turn numbers for an agent pipe; then **Project rules** and **Yours** as tick lists, each name linking to its rule page. A bar down a field's left marks it changed from the version in effect. Save / Cancel under the form; **Delete pipe** top right opens a dialog that checks what uses it first, then either names the pipelines and running roots that refuse it or the rules left unattached and your attachments that come off.
- **Sign-off's page** has its rules, model, effort, turns and looks, and no plumber.
- **The plumber** drafts in the form as it goes; you can edit there too, and your edits go with your next message. It can't tick rules or set looks: those are yours (your call). When it changes nothing it says so and tells you what to do on the form.
- **Change <pipe> pipe** on an escalated card (beside Change <rule> and Override) opens the pipe's page with the case and "Back to <pipe> on <root>". Save restarts that run fresh by itself and writes a B-aide turn with the commit and the `pipe.md` diff into its conversation.
- **Pipe looks elsewhere:** the node header's gradient takes the colour of the pipe its current step is on, the tree map's chip its icon; pipes without them keep today's look. The approval view shows "pipe version <hash>".
- **Settings > Agents:** real figures from `usage.jsonl` on the legislator and plumber cards; below them each project's pipes, one read-only card each, with its settings, its figures and "Edit on its page". The sample figures are gone.
- **Links:** a Pipelines row's pipe name, and each pipe listed on a rule's page, open the pipe's page.

**Open:**
- The plumber's replies are shown as plain text, so its Markdown lists and bold show as `-` and `**` (the legislator's do too).
- Saves and Delete take several seconds on this machine (git on Windows); the button says Saving… meanwhile.
- A pipe added from the Pipelines tab goes after Sign-off (chunk 10's picker); drag it into place.

## Your library

Built 2026-12-13 (chunk 12 of [pipeline-build.md](pipeline-build.md)), **needs your review**. To try it: run B-aide, open a pipe on **Pipes** and press **Save to my library**; then **Pipes > Yours**, pick another project and **Add to project**.

- **The bar** at the top of a project's pipe or pipeline (`src/components/library/library-bar.tsx`): "Not in your library" or "Copied from your library's X at <version>", in orange when your library is newer or it changed here; **Update from library** and **Save to my library**. On a library page it's a project picker and **Add to project**.
- **The copy dialog** (`copy-dialog.tsx`): the diff(s) on top, two-sided when both could have changed ("<project> since v" / "Your library since v"), unchanged runs folded; then one row per pipeline, pipe and rule with what happens to it; a clash has radios (Use the project's / Replace it / Copy in as <id>), Replace names what else uses it, and Copy waits until every different clash is chosen.
- **Yours** on Pipes and Pipelines: your library's pipes and pipelines, made and edited there like a project's (plumber included); a library pipe's rules are a list of your rules, linking to Rules > User.
- **New pipeline** in the Pipelines sidebar: a name, then a row with only Sign-off.
- **New endeavor:** the picker has "Your library (copied in when you send)"; sending copies it in, asking only when something clashes.
- **Settings > Your library:** where it is, the remote with Set/Remove, Sync with "n to push, n to take in", and the last result.

**Open:**
- The dialog is long for a whole pipeline (a row per pipe and rule); collapse the "the same" rows?
- The diff blocks scroll sideways for long lines rather than wrapping.
- Saves and copies take several seconds on Windows (two commits for Save to my library).
- The rule page's back link reads "Your rules rules" (from chunk 9).

## The Rules tab and the legislator, on real data

Built 2026-12-10 (chunk 9 of [pipeline-build.md](pipeline-build.md)), **needs your review.** It replaces item 3's sample page and item 7's suggestions.

- **To try it:** Rules › a project › **Create New**, and tell the legislator the rule you want (say which kind); its edits land on the form when its turn ends. Edit the form yourself, or reply; **Create rule** / **Save** commits on the project's `complete`. To attach it, add its name to a pipe's `rules:` until the pipe's page exists. Then start a root: an agentic rule shows in the agent's behaviour; a mechanical one runs at the exit. Let one fail three times to see **Change <rule>** next to Override on the card.
- **The Rules tab:** one page per project and one called **User**. Each lists the rules being drafted, then the rules on pipes (each card with its kind and the pipes it's on), then **Unattached**.
- **The rule page:** the form beside the legislator. A **Kind** toggle (Agentic: Instructions and Tools; Mechanical: Steps, run or confirm, and Paths), the folder's other files, collapsed and editable, and a read-only line naming the pipes it's on. Fields that differ from the version in effect get a bar, and a collapsed section shows before and after. The checks (errors, then warnings about missing commands) sit beside Save. **Delete rule** asks first and becomes "Save: delete it" with **Keep it**. Save and Cancel go back to the card that started the change, or to the rule.
- **The legislator's chat:** "Changed: …" under each reply, as code computed it; **Stop** while it works; **Retry** after a failure; B-aide's own notes as muted lines.
- **On the card:** **Change <rule>** next to Override on an escalated run, and a box per suggestion with the proposal, **Accept** (opens the legislator) and **Dismiss**. A pipe suggestion's Accept is disabled until the plumber.
- **Open:** where a rule's failures and declined suggestions show (the per-rule log); whether a suggestion should notify you.

## 3. Rule-change page

**Replaced 2026-12-10** by the entry above: the samples and the scripted legislator are gone.


Built 2026-12-03, needs your review. It's the rule's own page in the Rules tab (`src/pages/rules/rule-form-page.tsx`): the form in two thirds, the legislator (`legislator-chat.tsx`) in the last third. Sample data is in `src/pages/rules/sample-rule-changes.ts`, with a scripted legislator. To try it: Review › color-tokens (an escalation, one turn in) or typecheck (fails on the current code); any agentic rule, or **Create New**, to watch an edit land.

- **Both edit.** The legislator's edits land on the form as it makes them, and each changed field flashes. The form and Save lock while it works. Your edits since its last turn show as "You edited: …" above your next message.
- **Nothing starts on open.** Your first message starts the session. One session per rule.
- **What changed, by code:** "Changed: …" under each reply; a bar beside every field that differs from the version in effect; a collapsed "Changed from the version in effect" section with before and after.
- **Tests** are reported in the legislator's replies. An alert beside Save says when a review command's steps or files changed after its last run, and another when the check fails on the current code.
- **Save / Cancel** are Accept / Discard, returning to `?from=` when given. Leaving without saving discards.
- **Files:** a rule's scripts show under its steps, collapsed, editable.
- **Rule cards** get an "Open change" badge.
- `Alert` is new in `@ui`.

- **Stop and Retry** (built 2026-12-03): while the legislator tries a command, the chat shows it with its time and **Stop** (the legislator can't read a message until the command returns, so it's a control). Stopping ends its turn with what that means. A failed run shows what happened with **Retry**, and the header says Failed. Try Stop on Review › typecheck (send any message), Retry on Build › ui.

## 4. Run states on the endeavor card

Built 2026-12-03, needs your review. Pick a **Building** situation from the sample picker on any node: running checks, paused (usage limit), failed (turn limit). Types in `shared/api-types.ts` (`RunHalt`, `RunFailure`, `CheckRun`), views in `src/components/endeavor/run-states.tsx`.

- **Failed** (turn limit, or a crash or full context after its automatic retry): `halt: 'failed'`, not acting, so a red outline and a warning sign in the pill. The body says what happened ("Build failed: it reached its 100-turn limit partway through task 1") over the last lines of output, and **Retry** is the action. It's awaiting action, so it notifies like any other.
- **Paused on the usage limit:** `halt: 'paused'`, still acting, so the outline stays yellow (nothing waits on you) and a clock replaces the pill's spinner. The run line leads with "Paused on the usage limit, resumes 3:40 PM". The limit is account-wide, so the map header shows it once too, as a chip under the node count: "Usage limit · resumes 3:40 PM", with how many runs are paused on hover.
- **Running checks:** the review commands at a task's `submit`, one row each with its status and time. A running one counts up and has **Stop**, which fails that rule with its output so far; a failed one shows its output.
- **Queued:** gone. `limits.maxConcurrentSessions` was removed 2026-12-03, so nothing waits for a slot; add a limit back if parallel runs turn out to burn usage too fast.

- **Stop on sign-off's checks** (built 2026-12-03): a running check counts up and has **Stop**; it fails with its output so far and becomes a fix task, like any failure while preparing, and the next check starts. Try it on **Sign-off, preparing**.

## 5. Publish steps

Built 2026-12-03, needs your review. Types in `shared/api-types.ts` (`Procedure`, `ProcedureStep`, `PublishPlace`), the view in `src/components/endeavor/procedure.tsx`. (2026-12-03: the sample endeavor and its picker are deleted, so this view shows again once the stage runs for real.)

- **The body** replaces the sign-off page once Sign off is pressed: what it runs ("Signed off, publishing as Feature", the rule's description), the start commit, steps done, and what finishing ships. Then the steps in order, the merge first and marked as B-aide's.
- **Steps:** a running `run` step counts up with **Stop**; a waiting `confirm` has a hand and a note that nothing is locked while it waits; a failed step shows why (exit code, or "complete moved while this step ran"), its last lines and **Full output**; a skipped one is struck through; after an abort, the steps never reached say "not run".
- **Actions** are the card's: **Continue** / **Abort** at a confirm, **Retry step** / **Skip step** / **Abort** after a failure, none while a step runs (Stop is on its row). There's no message box after Sign off: nobody to write to. The card drops its footer when it has nothing in it.
- **Pills,** by `activity.publish`: Publishing (spinner, yellow), Confirm step N (hand, red), Stopped at step N (warning, red), Aborted (red: it still needs publishing), Shipped (green check). `signed-off` and `shipped` are new node states, the root's two endings.
- **Shipped:** one line saying when.

**Revised 2026-12-03: publish is the endeavor's, one flow with Sign off** ([agents.md](agents.md#publish)). One root, one sign-off, one procedure. Ship later and the project's Publish control (was 5b) are gone, and so are their variants in the code. What's on `complete` and not yet shipped rides along with the next procedure that pushes:

- **Carried** (`shared/api-types.ts`): a root signed off and not shipped, an accepted rule change, or a commit you made on `complete` by hand. The sign-off page's **also ships** line and a procedure's `ships` are both lists of it (`carriedText` in `procedure.tsx` words them). Try **Sign-off, ready**: a paused feature, a rule change and a hand commit.
- **Aborted** (try **Signed off, aborted**): the card's actions are **Publish again** and **Mark shipped**, with a line on what Publish again would also ship.
- **Publish again** (try **Publishing again, running step**): `startedBy: 'publish-again'`, from `complete`'s tip, no merge step, so its steps count from the rule's first.
- **Shipped another way** (`ShippedOtherwise`; try **Shipped, carried by a later root** and **Shipped, marked by hand**): the aborted procedure stays as the body, with one line on how the root shipped since.
- **Asking first** (decided 2026-12-03): **Abort** and **Mark shipped** ask before acting, since neither can be taken back, with `window.confirm` (Electron's own message box), the same as deleting from the sidebar. It's `confirm` on `ActionItem`, so any action can use it. **Skip step** acts at once: Retry is beside it, and the failed step's output is right there.

## 6. Build plan detail

**Retired 2026-12-09** (chunk 6 of [pipeline-build.md](pipeline-build.md)): Scope's plan is one Build session's brief, and its runs sit on the top node's card (see A consolidated unit on its top node's card above). `build-plan.tsx`, `review-log.tsx` and their types are gone; what's below is in git history for when per-run logs and suggestions come back (chunks 9 and 11).

Built 2026-12-03, needs your review. [agents.md](agents.md#scoping-session-the-plan-file). The plan is the card's body from the moment it's submitted until the build finishes (`src/components/endeavor/build-plan.tsx`). Types in `shared/api-types.ts` (`BuildPlan`, `PlanTask`, `TaskRun`, `PlanVersion`). (2026-12-03: the sample endeavor and its picker are deleted, so this view shows again once the stage runs for real.)

- **Waiting for Build plan:** what it is (3 tasks, 6 nodes), the **Approach**, the latest revision round open (your feedback, Claude's response, the changes list), the **Order**, then one collapsed row per task. A row's summary works as the file's table row: Task 1 · what it builds · file count · rules. Opening it shows Builds (linked), Files, Rules · tools, After, Goal, Reuse, Done and Other tasks build. Older rounds sit collapsed under **Versions** at the end.
- **What changed** (decided 2026-12-03): a task the latest round touched gets a "changed" tag ("new" for an added task), and each changed field a bar beside it.
- **While building** (decided 2026-12-03): the same rows, each with its status and time: waits for task 1, building · 1:35, running checks, merged · 10:12, failed, stopped by you, escalated to you. An open task leads with its run and folds its fields under **Plan entry**. A task that needs you starts open. Every round moves under Versions.
- **The task's Dialogue** (decided 2026-12-03; `task-dialogue.tsx`): an escalated task's **Override** and **Change rule** open its Dialogue in the side pane, beside the plan, with that control open. It shows the turns (code's escalation line, the build session's replies, yours), then **Override**, a native form with the failing rule and a required reason (the browser blocks an empty one), then **Change rule**, which picks the rule and opens its page with `?from=` back; what's wrong is your first message to the legislator there. Then a message box to the build session. Granting writes a line into the Dialogue and the task builds again. Try it on **Building, plan (escalated, failed)**, task 1.
- **Each task's actions are on its own row** (decided 2026-12-03), under its problem, since several tasks can need you at once: **Stop** while it builds, **Retry** after a failure or a stop, **Override** / **Change rule** under an escalation, Stop on a running check. The card's own row keeps build-wide actions only (Stop the whole build). It's `onTask(taskId, action)` on `BuildPlanBody`; the building samples respond to it.
- Collapsing is `Disclosure`, which is native `<details>`.

**Open:**
- **Writing to a task that isn't escalated.** A task's Dialogue only exists once it's escalated, so there's no way to message a build session that's merely running. The card's message box has no task to go to during a build.
- No **Plan build** state in the sample yet (the scoping session running before a plan exists).

## 7. `suggest_rule` in the review log

**Retired with item 6 on 2026-12-09:** `review-log.tsx` is gone. **Replaced 2026-12-10** by `suggest_change` on the card (see The Rules tab and the legislator, above).

Built 2026-12-03, needs your review. Try it on **Building, plan (checks, merged, suggestions)**, task 2 (`review-log.tsx`; sample cases and state in `src/pages/rules/sample-suggestions.ts`).

- **The review log is the task's** (decided 2026-12-03): under a task's run in the build plan, **Review** lists one round per review session, newest first, each with its commit, passed or failed, and a verdict per agent review rule. A failed verdict lists its problems as the build session got them (file and line, what, the fix). The newest round is open, and so is an older one with a suggestion waiting. The log stays on a merged task.
- **A suggestion sits under its verdict**, boxed: "Suggests changing build rule stripe-webhooks" or "Suggests a new review rule", the proposal, then **Accept** / **Dismiss**. Waiting suggestions are counted on the task's summary ("1 suggestion") and on the plan's heading line ("2 rule suggestions").
- **Accept** marks it accepted and opens the rule's page (the new-rule page for a new rule) with `?suggestion=` and `?from=` back. It arrives already started: code's line with the case (where it came from, the commit, the verdict, the proposal), then the legislator's first turn with its edits on the form. **Save** marks the suggestion done; **Cancel** (or Back) puts it back to open, to accept or dismiss again. While accepted, the box links back to the change.
- **Dismiss** asks nothing (nothing is lost): the box stays, muted, as "Dismissed", so the per-rule log can show it was declined.
- `ReviewRound`, `ReviewVerdict`, `ReviewProblem` and `RuleSuggestion` are in `shared/api-types.ts`; `TaskRun.reviews` holds the log. Sample rules gained `stripe-webhooks` (build) and `api-contract` (agentic review).

**Open:**
- **The per-rule log** (a rule's failures, and the suggestions made and declined about it) has no page yet. It likely belongs on the rule's page.
- **Getting told.** A suggestion only shows on its task's row; nothing notifies you of one. A notification per suggestion may be too much while a build runs; a count on the root's card may be enough.
- **A reviewing status.** `TaskRun` has no `reviewing` state for while the review session runs; `checking` covers only the commands.
- Coming back from the rule page resets the card's sample situation (the sample picker's state, dev only).

## 8. Folders and creating a root endeavor

Built 2026-12-03, needs your review. Design in [language.md](language.md#folders). The Planned / Working / Complete groups are gone: the project's sidebar is your folders and roots, nested, arranged by dragging. URLs are `/endeavors/<project>/<id>`. Now real: the layout lives on `b-aide/_layout`, drafts in this machine's state (`src/pages/endeavors/project-store.ts`).

- **Optional drag and drop on any `InnerNav`** (`src/components/nav/nav-drag.tsx`; `NavMove`, `resolveNavDrop` and `applyNavMove` in `@ui`, `src/ui/Nav/nav-move.ts`). It's opt-in twice over: a nav drags only when given `onMove`, and only items with an `id`. The nav reports a move (`{ id, parentId, index }`) and the caller applies it, so it holds no data of its own. Drops go before or after a row, into a node (its middle half), or to the end of the top level (the space below the list). A node never goes inside itself, and a closed node opens when a drag rests on it. Uses the browser's own drag events, no library. Rail mode doesn't drag.
- **Nav items gained** `id`, `active` (highlight), `rename` (edit the label in place: double-click starts, Enter or leaving saves, Escape cancels) and, on a node, `onClick` alongside its toggle. A node shows its own icon after its chevron, and opens when a child is being renamed.
- **+ Folder / + Endeavor** sit in a row above All Projects. Both put what they make in the selected folder (highlighted, the one last clicked; clicking it again deselects it), or the top level.
- **A new root** (`new-endeavor.tsx`) is a draft until its first message: Title and **Publishes as** side by side, then the message box, with no explanation field (the first message is the explanation). Send stays blocked, keeping what you typed, until both are set, and says why on hover. Sending gives it a slug from the title and opens it on **New root, Dialogue starting**.
- Each root in the sidebar has its pill's icon in its pill's colour; a draft has a pencil.
- The message box takes `sendBlocked` (on `Endeavor`) for a reason it can't send yet.
- **Deleting** (decided 2026-12-03): hovering a folder or a draft shows an X at the row's right. It asks first with `window.confirm` (Electron's own message box): "Delete Growth folder? All contents will be moved to the parent." Deleting a folder moves what was in it up to its parent, in the folder's place; anything deeper keeps its own folders. Deleting a draft just drops it (nothing was made), and leaves its page if it was open. Roots have no X: nothing is deleted. It's `remove: { confirm, onRemove }` on a nav item, so any sidebar can offer it.

**Open:**
- Drag and drop has no keyboard path yet: none today, noted as a TODO in `nav-drag.tsx` with a proposal (Alt+arrows, reported through the same `onMove`).
- Scrolling while dragging in a long sidebar: Chromium (and so Electron) should scroll a scrollable box when a drag nears its edge on its own; not yet tried with a sidebar long enough. If it doesn't, the nav's drag provider scrolls the list itself near its edges.
- Hot reload can reset the sample tree while the layout survives, so a root made in this session shows by its slug. Dev only.

## 9. Usage view and endeavor stats

Built 2026-12-03, needs your review. Design in [agents.md](agents.md#measuring-and-tuning). Since chunk 11 (2026-12-10) Settings > Agents reads real figures from `usage.jsonl` (`server/usage.ts`); the two constants in `general-sections.tsx` are still samples.

- **The Usage view is Settings > Agents** (decided 2026-12-03): no separate view. Each agent's card puts its evidence under the setting it informs, so you read and tune in one place:
  - Under **Model / Effort**: runs since the settings took effect, the median and total cost, the startup context, and the outcomes (succeeded, hit the turn limit, stopped…). Fewer than 10 runs says "too few runs to judge yet", and nothing is flagged.
  - Under the **turn limit**: the median and 90th-percentile turns used, against the typical limit those runs had, and how many hit it.
- **Since the last change** (decided 2026-12-03): the figures cover runs made with the current settings. When they replaced other settings, a **Before** line gives the old figures (try it on Build and Review).
- **Flags** (decided 2026-12-03): a warning line under the setting, saying what code saw and what to consider ("2 of 42 runs hit the turn limit… Consider raising the per-node turns or the cap."), and a count on the card's header ("1 to look at"). Code flags; you change the setting.
- **Coming back** is a card of its own at the end of the section, since its two settings (`warmMinutes`, `smallTokens`, new in the Settings model as `comingBack`) are shared by every agent. A table gives each agent's returns (fresh, warm with its cache hits, small, Retry), and a warm resume that missed the cache is flagged there.
- **An endeavor's cost** (decided 2026-12-03; `endeavor-stats.tsx`): the full card's header shows the cost so far, beside the child count, covering the node and everything under it. Pressing it opens the breakdown in the side pane: the total and run count, **By agent** (runs, turns, cost, a bar for each one's share), and **By task** (runs, submits, review rounds, escalations, cost). `cost` on `Endeavor`; `EndeavorCost` and `AgentUsage` in `shared/api-types.ts`.
- **Settings > Limits** shows sample figures instead of placeholders: the subscription's share of its limit and when it resets, and API-key spend today and by the costliest endeavor, each against its cap when one is set.

**Open:**
- **The cost on a card with nothing run yet** (a new root) shows a few cents of Dialogue; it could hide until something has cost more than that.
- **No time view**: there's no chart of spend over days. The design doesn't ask for one.
- Outcomes split by model and effort are shown only as Before versus now, not as a full split across every setting a run recorded.

## 10. Terminal panel

Built 2026-12-03, needs your review (`src/components/terminal/`). It replaces the "Try it" button idea (a project start command); see agents.md, the sign-off page's "Not yet".

- **A bottom panel on every page** (decided 2026-12-03), under the work area, VS Code style. Open it with **Ctrl+`** (a keybind in Settings > Keybinds) or by **dragging up from the window's bottom edge**. Drag its top edge to resize; drag it below 80px to close it. The chevron (or Ctrl+` again) hides it; terminals keep running while it's hidden.
- **No buttons to open one** (decided 2026-12-03): it always lands in the worktree of what you're looking at. That's the open endeavor's worktree (`~/.b-aide/wt/<project key>/<root>`, with that worktree's `$PORT`), or the project folder on Rules and Settings. It reuses a terminal already in that worktree rather than starting another; **+** starts another there.
- **Tabs, one per terminal**, named for the worktree ("Checkout · endeavor"), each with an X.
- **Unused terminals close when you leave the page** (decided 2026-12-03): one you haven't typed in shows its name in italics, like an editor's preview tab. Leaving the page it was opened on closes it. Once you've run a command it stays until you close its tab.
- The notification tray moves up above the panel (the panel sets `--terminal-height`).
- **Rendering** (decided 2026-12-03): a scripted sample for now, a `<pre>` and a command line (`pnpm dev`, `git status`, `git log`, `ls`, `clear`). The real one will run a shell in the worktree through node-pty (a native module rebuilt for Electron) and draw it with xterm.js. Neither is a dependency yet.

**Open:**
- **A task's worktree.** While a task builds a node, the node's page could open the task's worktree instead of the endeavor's; today it's always the root's.
- **When B-aide removes a worktree** (a task merged, an endeavor signed off) with a terminal still running in it: end it and mark the tab, or ask first.
- **Links in output** (`http://localhost:5188/`) could open in the browser.
- Hot reload can leave two copies of the terminal store in dev; a full reload fixes it.

## Docs and code that disagree

- Nothing known. (The README's `/settings` for setup was fixed to `/setup` 2026-12-03.)
