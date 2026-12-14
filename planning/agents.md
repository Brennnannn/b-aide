# B-aide agents

How B-aide configures, starts and brings back the agents it runs, and what only you decide. Rewritten 2026-12-14, after the pipeline was built, as the design as it stands. **This is a design doc; the program never reads it.** What agents are actually told is in `server/prompts/` (editable in Settings > Agent prompts) and in the tool descriptions in `server/pipeline/tools.ts`, `server/rules/legislator.ts` and `server/pipes/plumber.ts`. The reasons behind the pipeline are in [conceptual/pipeline.md](conceptual/pipeline.md), which wins where the two differ. The old per-agent designs (Dialogue, scoping, build and review sessions, publish) are in git history before chunk 13. Terms are in [language.md](language.md).

## Which agents there are

- **Agent pipes:** yours. Each pipe in a pipeline that isn't mechanical runs an agent with the base prompt, built-in tools, model, effort and turn limit in its `pipe.md`, written with the plumber (see [conceptual/pipeline.md](conceptual/pipeline.md#what-a-pipe-holds)). One session per pipe per unit.
- **Sign-off's agent:** built in. B-aide's fixed prompt (`sign-off.md`) with `Bash`; its rules and model are on Sign-off's page.
- **The legislator:** writes rules with you (see [rules.md](rules.md#changing-rules)).
- **The plumber:** writes pipes with you (see [conceptual/pipeline.md](conceptual/pipeline.md#the-plumber)).

The legislator and the plumber are fixed agents outside every pipeline, set in Settings > Agents: what edits configuration is never configuration. **B-aide starts every agent itself**; no agent starts another, so results land in files and git instead of piling up in a parent's context.

## Configuring any agent

Token use climbs when an agent starts with more context than it needs, or explores to fill gaps in a vague brief, and every tool call re-sends its whole context. So for every agent:

- **A precise brief.** The first message names the unit, its nodes, the worktree, and what came in from the pipe before; an agent that has to explore to work out its task pays for every exploring call.
- **Only the tools it needs.** Built-in tools from an allowlist (`--tools`), and B-aide's MCP server listing only the tools its position gets (see [Tools by position](#tools-by-position)). Your own MCP servers, skills, plugins and claude.ai connectors stay out.
- **Our system text, not Claude Code's.** `--system-prompt-file` replaces Claude Code's built-in prompt, so the whole system text is ours, readable end to end in the run folder's `system.md`.
- **A deliberately chosen model, and a turn limit,** per pipe. The limit is a backstop the agent isn't told about.
- **A short report back.** Details go into files; a reply is a line or two.
- **Measured, not assumed.** Every run's usage is logged, and Settings > Agents shows it beside each setting (see [Measuring and tuning](#measuring-and-tuning)).

### The system text

Assembled by code, in this order, and byte-identical for every run with the same inputs:

1. **`pipe.md`:** B-aide's shared block for every agent pipe: nodes, IDs, units and approvals; the verbs and when to use each; that only tool calls reach anyone; that B-aide's files change only through its tools.
2. **`pipe.node.md`** for a node pipe (the tree tools), **`pipe.unit.md`** for a consolidated one.
3. **The pipe's base prompt**, from its `pipe.md` on `complete`'s tip (Sign-off: `sign-off.md`).
4. **Its agentic rules**, sorted by name, as `<rule name="…">` blocks, with their embedded commands already run (see [rules.md](rules.md#injected-not-invoked)).

The legislator's and the plumber's are their own fixed text (`legislator.md`, `plumber.md`). **When and why in the system text, what in the tool:** the text says when to use each tool; each tool's schema says what it takes. Each fact lives in one place.

### The first message

One template per kind of agent (`pipe.first-message.md`, `legislator.first-message.md`, `plumber.first-message.md`), filled by code: for a pipe, the unit as one tree (or the node with its breadcrumb), the artifact from the pipe before, the conversation so far, any concern or redo it comes back for, the worktree's path, then the instruction. Anything Claude Code's own prompt would have supplied that an agent needs (the working folder, since `Read` takes absolute paths) goes here. The case of an escalation or suggestion goes in the legislator's or plumber's first message, not their system text: it's partly other agents' words, material to weigh rather than instructions.

### Tools by position

B-aide's tools come from where a pipe sits, not from a field you set:

| Who | Gets |
|---|---|
| Every agent pipe | `offer_approval`, `throw_concern`, `reply`, `breadcrumb`, `suggest_change` |
| A node pipe (applies to a node, before any consolidation) | also `write_answer`, `create_child`, `update_child`, `delete_child`, `history` |
| A consolidated pipe | also `history` |
| The legislator | `write_rule`, `write_rule_file`, `delete_rule`, `reply`, `breadcrumb`; built-ins `Read`, `Grep`, `Glob`, `WebSearch`, `WebFetch` |
| The plumber | `write_pipe`, `reply`, `breadcrumb`; built-ins `Read`, `Grep`, `Glob` |

An agent pipe's built-in tools are its `pipe.md`'s `tools:` (default `Read`, `Grep`, `Glob`); Sign-off's agent has `Read`, `Grep`, `Glob` and `Bash`. What each verb does is in [language.md](language.md#agent-tools).

## Launching any agent

Every agent is a headless `claude -p` process started by B-aide's code (`server/agents/launch.ts`), stdin closed, the host's `CLAUDE_*` variables removed. Flags verified against Claude Code 2.1.325 ([Launch findings](#launch-findings)).

| | Every agent |
|---|---|
| System text | `--system-prompt-file <run folder>/system.md`. Claude Code adds one line of its own before it, and sends the environment, the model's name, the date and your email as separate messages. A resume reuses the session's stored file |
| Working folder | Its worktree, as the process's working directory |
| Built-in tools | `--tools "<list>"`. Never `Agent` |
| MCP | `--mcp-config <run folder>/mcp.json` with `--strict-mcp-config`: B-aide's server alone, started for this session so it lists only this session's tools. `MCP_TOOL_TIMEOUT` raised very high, since `offer_approval` waits for the exit's checks |
| Permissions | `--permission-prompts none`: anything that would prompt is denied at once and listed in the result's `permission_denials`. `--allowedTools` covers its built-ins and `mcp__b-aide__*` |
| Settings | `--setting-sources ""`, so your user, project and local settings and hooks stay out; `--settings <run folder>/claude-settings.json` applies ours (`autoMemoryEnabled: false`) |
| CLAUDE.md | Kept, through `--add-dir <worktree>` with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`, which brings CLAUDE.md and nothing else (left out for the legislator on your rules) |
| Skills, commands | None (`--disable-slash-commands`); rules reach agents only injected |
| Session ID | `--session-id <uuid>` chosen by code, so any run can be resumed |
| Output | `--output-format stream-json --verbose`: code logs usage per call, reads the context size, shows progress, and reads `rate_limit_event` lines |
| End of a run | The `result` line, not the process exiting (a background shell keeps `claude -p` alive). Code then kills the process tree (`taskkill /T /F` on Windows), which frees `$PORT` |
| Model, effort, turns | `--model`, `--effort`, `--max-turns` from the pipe (or `agents.legislator` / `agents.plumber` in your settings), never changed within a session. A pipe's turns are `min(cap, base + perNode × nodes in the unit)` (default 40 + 20 × nodes, capped at 150); the legislator and plumber get 40 |
| Cache lifetime | One hour (`ENABLE_PROMPT_CACHING_1H=1`): on an API key a cache write costs 2× instead of 1.25×, and pays for itself whenever a session is resumed after more than 5 minutes idle |
| Compaction | Off (`DISABLE_AUTO_COMPACT=1`). An agent that comes back cold starts fresh from files |
| Run folder | `~/.b-aide/runs/<session id>/`, `--add-dir`ed: the system text, MCP config, settings, and long tool output |
| Connection | Only a subscription login is wired; a model on an API-key connection is refused with a message. API keys are [open](#open) |

## Coming back

**One mechanism for every agent** (`server/agents/sessions.ts`). For each session code keeps its ID, the time of its last call and its context size then. When the agent is needed again:

- **Resume** (`--resume <id>`, same flags, the stored system text) if the session is **warm** (last call under `warmMinutes`, 55, inside the one-hour cache) or **small** (context under `smallTokens`, 30,000, where resending it costs about what a fresh start does). The message holds only what's new, then the instruction.
- **Otherwise start fresh:** the first-message template with what applies (the conversation so far, the work in the worktree), then what's new. A fresh session starts from files and B-aide's state, never a summary.
- **Always fresh:** a Start on a pipe; after a full context; after you edited turns the session already saw; after a plumber Save restarts an escalated run.

A resume keeps the system text it started with (Claude Code's `--system-prompt-snapshot` holds it anyway), so a rule or prompt change reaches a session at its next fresh start; checks never lag, since mechanical rules are read from `complete` at each exit. The thresholds are settings, the same for every agent, with their evidence on Settings > Agents.

## When a run fails

A session never sees its own turn or token count, so the run just ends, and code decides what follows:

| What happens | Then |
|---|---|
| Turn limit reached | The run fails to the card, with its last output and **Retry**, which comes back through the one path with a "carry on" message and a fresh count |
| Crash or API error | One automatic retry, then it fails as above |
| Context full | One automatic fresh session; if that fills too, it fails as above |
| Usage limit | Not a failure: the run shows as paused until `resetsAt` (from `rate_limit_event`), then comes back by itself. The last reading is kept in `~/.b-aide/rate-limit.json` and shown in Settings > Limits |

A failed run's work stays in its worktree, committed or not.

## Measuring and tuning

**Words.** A **run** is one `claude -p` process. A **session** (one session ID) has one or more runs: each resume is a new run. A **call** is one request to the model inside a run.

**Where the numbers come from.** `stream-json` prints each call's usage (count each `message.id` once; output counts there are partial, so final ones come from the transcript), and the `result` line gives turns, duration, why the run ended and the run's own usage in `model_usage_since_last_result`. `total_cost_usd` is per session and cumulative, so it's never read as a run's cost.

**The log, nothing in the repo:**

- **Per call:** `usage.jsonl` in the session's run folder.
- **Per run:** one line in `~/.b-aide/usage.jsonl`: project, pipe ID (or legislator, plumber), unit, how it started (fresh, warm, small, retry), how it ended, turns against the limit, duration, totals and their cost-weighted sum, startup context, whether a resume hit the cache, the settings in force, and the pipe version it ran with.

**Settings > Agents** shows the legislator's and plumber's cards with their settings, then one read-only card per pipe, grouped by project, linking to its page. **Every figure is real, from `usage.jsonl`**: runs, turns against the limit, runs that hit it, cost, outcomes. **Code flags, you decide:** a setting is flagged when its evidence looks off (a run hit the turn limit, the 90th percentile is under a third of the limit, a warm resume missed the cache). No automatic adjusting: every run records what it ran with, so the figures split before and after a change.

**Settings > Limits** shows where you stand on your subscription: the last `rate_limit_event` reading, its window and when it resets.

**Where settings live.** A pipe's model, effort and turns are in its `pipe.md`, versioned with the project and edited on its page. B-aide's own (the legislator's and plumber's, `warmMinutes`, `smallTokens`, `escalateAfter`) are in `~/.b-aide/config.json`, one set for every project; it holds only what you've changed, and code holds the defaults. The split budget is a program constant, not a setting (see [language.md](language.md#splitting)).

## What only you decide

What only you may decide is a control in the UI, never an agent's tool: an agent can ask in a `reply` or propose with `suggest_change`, but code acts only on your press.

| Control | Where | Then |
|---|---|---|
| **Start** (with an optional message) | A pipe that starts manually, on a node's strip or card | The pipe on its unit, fresh |
| **Reply** | A run waiting on you | The agent again |
| **Accept** / **Decline** | An offer on a pipe that you approve | The approval lands (Accept), or your words go back to the agent |
| **Mark <pipe> done** | A pipe on a node, asks first | An approval with `B-aide-Marked:`, no steps run |
| **Override** | An escalated rule: you name the rule and a reason | `B-aide-Override:` on the approval; the agent carries on |
| **Change <rule>** | An escalated card | The legislator, with the case; Save resumes the run |
| **Change <pipe> pipe** | An escalated card (rule escalations, not Sign-off) | The plumber, with the case; Save restarts the run fresh |
| **Accept** / **Dismiss** on a suggestion | A `suggest_change` on the card | The legislator or plumber with it; or it's recorded as declined |
| **Save** / **Cancel** | A rule's or pipe's page | One commit on `complete` (or your library), or nothing |
| **Continue**, **Abort** | A `confirm` step | The next step; or the rule fails (at an exit) / the run stops |
| **Retry step**, **Skip step**, **Abort** | A mechanical pipe's failed step | That step again, the next step, or nothing |
| **Retry**, **Stop** | A failed run; a running one | The agent again through the one path; or the run stops, its work kept |
| **Sign off** | Sign-off's page, once prepared | The `--no-ff` merge into `complete`, then the pipes after it |
| **Decline** | An offer on an agentless pipe (Sign-off included): you pick the earlier pipe, optional nodes and your words | A concern from that pipe, which pauses as the thrower |
| **Save** a pipeline | The Pipelines tab | One commit; new roots run it |

## Launch findings

Verified 2026-11-19 against Claude Code 2.1.325 in a scratch repo (about 40 runs on Haiku 5.5, a Pro subscription), and still what the launch relies on:

- **`--max-turns`** works though `--help` doesn't list it; reaching it ends the run with `terminal_reason: "max_turns"`, exit 1. It counts per run.
- **`stream-json` needs `--verbose`** in print mode. Each content block repeats its message's `usage`; output counts on the stream are partial; the transcript (`~/.claude/projects/<folder>/<session id>.jsonl`) has final figures. Cache writes say `ephemeral_1h` or `ephemeral_5m`.
- **A run that can't call the model** still ends with a `result` line (`terminal_reason: "api_error"`).
- **Usage limits:** `rate_limit_event` lines carry `status`, `rateLimitType`, `utilization` and `resetsAt`.
- **Your connectors load unless `--strict-mcp-config`** (17.9k tokens of startup context without it, 1.9k with).
- **Resuming** with the same flags reads the earlier context from cache; the system prompt snapshot holds even when a different file is passed; a run killed with `taskkill /T /F` resumes, not knowing it was interrupted, so the "carry on" message says so.
- **CLAUDE.md and memory:** `--setting-sources ""` drops CLAUDE.md and your hooks; `--add-dir <worktree>` with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` brings CLAUDE.md back alone; `autoMemoryEnabled: false` turns memory off.
- **Permissions:** with `--permission-prompts none`, `Read`, `Grep` and `Glob` need no rule inside the working folder and `--add-dir` folders; anything else not allowed is denied at once.
- **MCP:** `${VAR}` expands in an `--mcp-config` file; Claude Code doesn't check a call against its schema, so B-aide's server checks every call's shape itself. `MCP_TOOL_TIMEOUT=86400000` is accepted.
- **Background shells** keep `claude -p` alive after its `result` line, and survive killing `claude.exe` alone; `taskkill /T /F` ends them.
- **Compaction off:** `DISABLE_AUTO_COMPACT=1`. **Stdin:** `-p` waits 3 seconds for it unless closed.
- **Auth:** the standalone CLI has its own sign-in (`claude auth login`), which `/setup` starts.

## Open

- **API-key connections:** running agents on one, with spend caps and a per-root cost figure. Today a model on an API key is refused, and Limits shows only the subscription.
- **Not yet seen in a real run:** a full context in `stream-json`, a refusal by a usage limit, that no compaction happens in a long run.
- **Running one pipe for real from the plumber,** to try a prompt (parked in [conceptual/pipeline.md](conceptual/pipeline.md#parked)).
