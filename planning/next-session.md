# Next session: remaining UI design

Written 2026-12-03 at the end of the session that built UI items 3 to 5. Paste the prompt below into a new session.

---

We're continuing B-aide's UI design on the `edit-design` branch (this project doesn't use pull requests: commit and push the branch). The UI is being designed against sample data before the internals are built, so its shapes become the state types the logic will produce.

Read `planning/ui-todo.md` first: it's the list of UI still to design, with what's built, how to try each piece from the sample pickers, and the open questions. `planning/agents.md`, `planning/language.md`, `planning/rules.md` and `planning/settings.md` hold the design it's built from. Sample data is marked TEMPORARY in the code.

**Start with the publish follow-up.** On 2026-12-03 we decided publish is the endeavor's, one flow with Sign off: one root, one sign-off, one procedure, its kind picked when the root is created. Ship later and the project's Publish control are gone; what's on `complete` and not yet shipped rides along with the next procedure, named by the sign-off page's "also ships" line. The docs are updated; the code from item 5 still has the old model. The list of changes is under item 5 in `ui-todo.md` ("To change in code"). Also settle item 5's open question: should Abort and Skip step ask before acting?

**Then the remaining UI design, roughly in this order:**

1. **Item 8, creating a root endeavor.** No "new endeavor" flow exists. It's where the publish kind is picked, and it's the start of everything else.
2. **Item 6, build plan detail.** The plan's Approach, each task with its nodes, files and `after` order, and the Versions block with feedback rounds.
3. **Item 7, `suggest_rule` in the review log.** Accept starts the legislator (on the rule's page, `?from=` back to the log); Dismiss logs it as declined.
4. **Item 9, the Usage view and endeavor stats.** One row per agent, each setting beside its evidence, flagged settings, editing in place; cost by agent and by task per endeavor. Settings > Limits now only has the two spend caps.
5. **Item 10, the terminal panel.** A VS Code-style terminal inside B-aide, opened in a worktree (the endeavor's from the sign-off page, a task's from its card).

**Smaller open items** (each noted in `ui-todo.md`):
- Notifications: a second way into the history once the tray is empty (a bell in the title bar?), and whether a history entry shows its node has since been handled.
- Setup: how an edited setup command saves (it becomes a commit on the complete branch), and whether Accounts on Setup is just the Connect pane.
- Rule page (item 3): a Stop control for a long `try_rule` run and Retry after a failed legislator run, both designed in agents.md and left out.
- Run states (item 4): the sign-off page's check list has no Stop yet; it could use `CheckRunsView`.
- Docs and code disagree: the README says setup is at `/settings`; the code uses `/setup`.
- Items 1 to 5 are built and still marked "needs your review".

**How we've been working:** ask follow-up questions before building a design with real choices in it, recommending an answer with each. Build against sample data, typecheck with `pnpm tsc -b`, and check each state in the browser preview (`dev` in `.claude/launch.json`) before reporting. Update `ui-todo.md` (and the design docs when a decision changes) as part of each item. Commit and push when I ask.
