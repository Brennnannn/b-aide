# B-aide rules

How B-aide checks and guides its agents. Rewritten 2026-12-14, after the pipeline was built, as the design as it stands; the reasons behind each choice are in [conceptual/pipeline.md](conceptual/pipeline.md) (it wins where they differ) and the build notes in [pipeline-build.md](pipeline-build.md). The old design (five rule types tied to the fixed chain's steps, review sessions, publish rules) is in git history before chunk 13. Terms are in [language.md](language.md).

## The principle: compute what can be computed

Natural-language instructions are probabilistic. An agent told "use only the design tokens" will mostly comply, and sometimes won't. When a rule *can* be checked by code, check it by code:

- A type error is a compiler's job, not a model's.
- "Use only these colours" is a lint rule.
- "Every node is reached" is a check on the tree.

Rules exist for what can't be computed: judgment, taste, a project's conventions. Even then, give the agent the facts it needs (inject the token list) rather than asking it to go and find them.

Each check sits as early as it can catch the problem: a mechanical rule at the exit of the pipe whose work it checks catches it before anything is built on top.

## Two kinds of rule

Decided 2026-12-03. A rule is **agentic** or **mechanical**, and the file's shape says which. **Any pipe can have either kind**; nothing ties a rule to a step.

- **Agentic:** guidance an agent reads. Its body is injected into the system text of every agent pipe it's attached to.
- **Mechanical:** steps code runs, with no tokens. At an agent pipe's exit (when the agent offers approval) or as the whole work of a mechanical pipe.

```markdown
---
name: typecheck
description: The project type-checks.
steps:
  - run: pnpm check-types
paths: ["**/*.ts", "**/*.tsx"]
---
```

```markdown
---
name: plain-words
description: Write for someone outside the project.
---
Say what a thing does before naming it. ...
```

- **`steps:`** makes a rule mechanical: a list of `run:` (a command under the [command contract](#command-contract)) and `confirm:` (text that pauses for your **Continue**, or **Abort**). A mechanical rule has no body.
- **`paths:`** (mechanical only): globs, relative to the repo. A rule with none always runs; one with some runs only when the change touches a match.
- **`tools:`** (agentic only): MCP servers and built-in tools the rule needs (see [Tools](#tools)).
- Steps longer than one line are saved as YAML `|` block text.

## Layout

```
b-aide/rules/
  typecheck/SKILL.md
  plain-words/SKILL.md
  build-check/
    SKILL.md
    check.mjs        a script a step runs, beside the rule
```

- **Flat:** one folder per rule under `b-aide/rules/`, named for the rule. Names are slugs, unique in their scope.
- **Each folder is a Claude Code skill** (`SKILL.md` with `name` and `description`), so a rule can also be used as a skill in your own sessions; `paths:` there means what it means to Claude Code.
- **Read from `complete`'s tip**, never from an endeavor branch: rules aren't part of an endeavor's work, and Sign-off refuses an endeavor whose own diff touches `b-aide/rules/`. A rule change reaches every root at once, with nothing copied onto endeavor branches (Propagate is gone).
- **Your rules** live in `~/.b-aide/rules/`, your library (see [language.md](language.md#where-files-live)). They do two jobs: the rules your library's pipes carry, copied into a project with the pipe; and personal rules you tick on a project's pipe without copying them (kept in `~/.b-aide/attachments.json`, keyed by the project's first commit, so every clone shares them). Your attached rules apply only on your machine.

## Attaching

**A rule applies where a pipe lists it.** A project pipe's `pipe.md` has `rules:`, the project rules ticked on its page; your rules ticked there go in `attachments.json` instead. Both wait for the page's Save.

- **The pipe's page** is where you attach: two lists of ticks, Project and Yours. A rule's page shows which pipes list it, read-only, and the Rules tab lists **Unattached** rules apart.
- **Sign-off** takes rules as any pipe does, on its own page.
- **An agent pipe** gets its agentic rules injected, sorted by name, after its prompt; its mechanical rules run at its exit.
- **A mechanical pipe** runs its mechanical rules as its work. Agentic rules on it do nothing.

## Injected, not invoked

An agentic rule reaches its agent as text in the system prompt (the file passed with `--system-prompt-file`; see [agents.md](agents.md#launching-any-agent)), as `<rule name="…">` blocks, rather than as a skill. A skill's body only loads if the model decides to invoke it, and models sometimes don't; injected text is always in context, and cached.

- **Embedded commands:** a skill can contain `` !`command` ``, which Claude Code runs when the skill loads. Injection bypasses that, so **B-aide runs those commands itself** in the run's worktree when it builds the system text, and injects their output. The agent gets current facts (the token list, the database schema) without fetching them.
- **Read at each fresh start.** A resumed session keeps the system text it started with; the next fresh start gets the rules as they are on `complete` then.

## Tools

An agentic rule can name what it needs in `tools:`: MCP servers from the project's `.mcp.json` (your user-scope servers, from `~/.claude.json`, for your rules), and Claude Code's built-in tools by name (`WebFetch`, `WebSearch`). The rule says when a server helps and how to use it here; `.mcp.json` only says how to start it.

**Not built:** loading a rule's servers into the session. Today every agent pipe's run gets B-aide's MCP server alone (under `--strict-mcp-config`) and the built-in tools its pipe lists; a rule's `tools:` is saved and shown on the form, and nothing more. The design is that a session loads the union of its rules' tools, copied from `.mcp.json` into the run's MCP config with `mcp__<server>__*` added to `--allowedTools`, secrets left as `${VAR}` for the session's environment (from the project's `.env`). Plugins aren't loaded: put a plugin's server in `.mcp.json` and use its skills as rules.

A pipe's own built-in tools are the plumber's (its `tools:` in `pipe.md`); what a rule brings is the legislator's.

## Mechanical rules

### When they run

- **At an agent pipe's exit:** when the agent calls `offer_approval`, code commits its work, merges in the endeavor tip, then runs every mechanical rule on the pipe whose `paths:` the change matches. Failures go back to the agent as the call's result; it fixes them and offers again.
- **On a mechanical pipe:** its rules are its work. A failure stops it and comes to you.
- **A `confirm` step** pauses wherever it is (an exit, or a mechanical pipe) for your Continue or Abort. At an agent pipe's exit, Abort fails the rule, with your abort as its failure.
- **Sign-off** runs its rules in its own worktree, on the endeavor merged with `complete`, while preparing.
- **Overridden rules** count as passed and don't run.

### Command contract

What B-aide gives a `run:` step, and what it expects back:

| | |
|---|---|
| Shell | `sh -c "<run>"`, so `&&`, pipes and `$VAR` work the same on every machine; on Windows, the `sh` that comes with Git for Windows |
| Working directory | The unit's worktree, at the commit under test. For Sign-off, its own worktree. For a pipe after Sign-off, a worktree detached at `complete` |
| `B_AIDE_BASE` | The commit the unit's work started from, so a script can diff against it |
| `B_AIDE_CHANGED_FILES` | Changed file paths since `B_AIDE_BASE`, one per line |
| `B_AIDE_NODES` | The node IDs the unit covers, one per line |
| `B_AIDE_UNIT` | The unit's ID: a node ID, or `<top>@<pipe>` |
| `B_AIDE_PIPE` | The pipe's ID |
| `B_AIDE_ARTIFACT` | The file holding the unit's work, repo-relative: the node's file, or `<top>.<pipe>.md` for a consolidated unit. Absent where there's none |
| `PORT` | The worktree's own port |
| Exit code | `0` passes; anything else fails |
| Output | On failure, about the last 40 lines, with the full output's path. Keep it actionable: file, line, what's wrong, what to do instead |

Steps have no time limit. A running step shows its elapsed time with **Stop**; Stop, and B-aide itself stopping mid-step, kill the step's whole process tree (`taskkill /T /F` on Windows). An interrupted step counts as stopped, never retried by itself, since it might push or deploy twice.

Commands can use the project's own tools (its linter, type checker, test runner): every worktree gets the project's setup command when it's made (see [language.md](language.md#git)).

**Credentials:** every step runs as your own process, so `git push` and `gh` use your credential helper and login. No agent runs a step or sees a credential.

**Publishing** is no longer a rule type: a pipe after Sign-off (a mechanical Publish pipe whose rules push, open a pull request, wait for a deploy) does it, on `complete`. A rule that waits for you before shipping starts with `confirm: Ship now?`.

## When a check keeps failing

**Escalation threshold.** Each rule's failures are counted per pipe and unit: every time a failure is handed back to the agent counts one, and the count runs until that pipe's approval of the unit lands. At `escalateAfter` (Settings > General, default 3), and on every failure after, the run stops asking the agent to fix and asks you: the agent writes you a turn saying what keeps failing, what it tried and what it needs, and the card shows the failures.

Your answers on an escalated card:

- **Reply:** guidance; the agent carries on, the count unchanged.
- **Override** the rule: you name it and a reason. It counts as passed for this pipe on this unit, recorded as `B-aide-Override: <rule> (<reason>)` on the approval.
- **Change <rule>:** opens the rule's page with the case, the run waiting; the legislator works with you ([below](#changing-rules)). Save resets that rule's count and resumes the agent.
- **Change <pipe> pipe:** opens the plumber on the pipe (on rule escalations, not on Sign-off); Save restarts the run fresh, its work kept.

**Concerns** are counted the same way: repeated concerns between the same pipes on the same unit reach the threshold and ask you.

**Sign-off:** a check failing while it prepares becomes a fix thrown at the pipe right before it, which judges and fixes it like any concern; the fixes share one count per rule. At `escalateAfter` no fix is thrown: Sign-off waits on you, with **Override** (recorded on the sign-off commit) and **Decline** (send it back to a pipe you pick). See [pipeline.md](conceptual/pipeline.md#sign-off-and-publish).

## Changing rules

**Only the legislator and you change rules**, and only you make a change take effect (Save). A check is never loosened by the session it checks: an agent pipe can only propose, with `suggest_change`.

- **The legislator** is a fixed agent outside every pipeline (configured in Settings > Agents). It works with you on a rule's page: the form in two thirds, its conversation in the last third. Opening a rule starts nothing; your first message does. **Both of you edit**: its `write_rule` / `write_rule_file` calls appear on the form, and your own edits go into its next message. One conversation per open change; a second request about the same rule joins it.
- **Its workspace** is a worktree detached at `complete`'s tip, per open change; the draft is the uncommitted files under `b-aide/rules/<name>/`. It takes `complete` in before every turn and at Save.
- **Its tools:** `write_rule`, `write_rule_file`, `delete_rule`, `reply`, `breadcrumb`, with `Read`, `Grep`, `Glob`, `WebSearch` and `WebFetch` (to find an existing linter option before writing a script). No `Bash` and **no `try_rule`**: a mechanical rule may act outside B-aide (push, deploy), so it's never run on trial. `write_rule` checks statically instead: `sh -n` syntax, the `$B_AIDE_…` variables named exist, the commands are on this machine (a warning), the fields fit the kind, the files a step names exist. "Trying" a rule means the next real run of a pipe that lists it.
- **Save** makes one commit on `complete` (or in your library, for your rules): subject `Rule: add|change|delete|rename <name>`, the legislator's last reply as the body, trailers `B-aide-Rule:` and, when a case started it, `B-aide-Prompted-By:`, the legislator's model as co-author. Rename and delete rewrite the `rules:` lists of the pipes that name the rule in the same commit. Refused, the draft kept, if the rule's folder moved on `complete` since the draft began, or your project folder has the same files uncommitted.
- **Cancel** discards the change; an escalated run gets a line saying so and stays escalated.
- **Three ways in:** **Change <rule>** on an escalated card; **Accept** on a `suggest_change(kind: rule)` (which opens the rule's page with the suggestion as its first message; **Dismiss** records it declined); and you, on the Rules tab (a project's page, or **Yours**).
- **Runs in flight:** a midway exit finishes with the steps it started with; the next offer uses the saved rule; an agentic rule is read at each fresh start; nothing restarts except the escalated run.

## Open

- **Loading a rule's `tools:`** into sessions (see [Tools](#tools)).
- Not yet seen live: Cancel from an escalation, Accept on a rule suggestion, a refused Save, rename and delete with their `rules:` rewrites, Change rule on Sign-off (chunk 9's Built note).
