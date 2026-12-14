import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SessionAgent } from '../state'
import type { SubscriptionLimit } from '../../shared/api-types'
import { cliEnv, findClaudeCli } from '../claude-cli'
import { configDir } from '../config'

/**
 * Starting an agent run (planning/agents.md, Launching any agent): a headless `claude -p`
 * process with B-aide's system text, B-aide's MCP server for its role, only its tools, none of
 * your settings, hooks, skills or connectors, and `stream-json` output that code reads for
 * progress and usage. A run ends at its `result` line, after which code kills the process tree.
 */

/** The app's folder (where `server/prompts` and `dist-electron/` are), found from this file's bundle. */
export const appRoot = (() => {
  let at = path.dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(at, 'server', 'prompts'))) return at
    at = path.dirname(at)
  }
  return process.cwd()
})()

export const runFolderFor = (sessionId: string) => path.join(configDir, 'runs', sessionId)

/** The local API's origin, learnt from the first request, so B-aide's MCP server can reach it. */
let apiOrigin: string | null = null
export const noteApiOrigin = (host: string | undefined) => {
  if (host && !apiOrigin) apiOrigin = `http://${host}`
}

export type RunSpec = {
  agent: SessionAgent
  sessionId: string
  /** Resume the session rather than start it. */
  resume: boolean
  cwd: string
  /** Assembled system text (written to the run folder on a fresh start; a resume reuses the stored file). */
  systemText: string
  /** The message: the first message, or what's new then the instruction. */
  message: string
  builtInTools: string[]
  model: string
  effort: string
  maxTurns: number
  /** Load the worktree's CLAUDE.md (Dialogue, build, review). */
  claudeMd: boolean
  /** The secret B-aide's MCP server sends back, so only this session can call its tools. */
  token: string
  /** Long-running tools (`submit`, `try_rule`): raise Claude Code's MCP timeout. */
  longTools?: boolean
  /** No one-hour cache for a session that's never resumed (review). */
  noLongCache?: boolean
}

/** One model call's usage, as `stream-json` reports it. */
export type CallUsage = { input: number; cacheWrite: number; cacheRead: number; output: number; cache1h: boolean }

export type RunEvents = {
  onInit?: (info: { model: string; tools: string[] }) => void
  onCall?: (call: { id: string; usage: CallUsage; contextTokens: number; tools: string[]; text: string }) => void
  onRateLimit?: (info: { status: string; resetsAt?: string; utilization?: number }) => void
  onEnd: (end: RunEnd) => void
}

export type RunOutcome = 'success' | 'turn-limit' | 'crash' | 'context-full' | 'usage-limit' | 'stopped'

export type RunEnd = {
  outcome: RunOutcome
  turns: number
  durationMs: number
  costUsd: number
  /** The `result` line's own words, or the process's last output for a crash. */
  text: string
  /** The run's last lines of output, for a failure view. */
  tail: string
  resetsAt?: string
  raw?: Record<string, unknown>
}

export type RunHandle = { stop: () => void; process: ChildProcess }

export const newToken = () => randomBytes(18).toString('hex')

/** Kills a run's whole process tree: anything the session left running (a dev server) goes too. */
export function killTree(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }
}

/** `anthropic.subscription/opus` → `opus` (the connection decides who pays; only the subscription is wired so far). */
function modelFlag(ref: string) {
  const [connection, model] = ref.split('/')
  if (connection?.endsWith('.apiKey')) throw new Error('Agents on an API key aren’t wired yet: pick a subscription model in Settings > Agents.')
  return model || 'opus'
}

/** Writes the run folder's files for a fresh start: the system text, MCP config, and our Claude Code settings. */
function prepareRunFolder(spec: RunSpec, folder: string) {
  mkdirSync(folder, { recursive: true })
  const systemFile = path.join(folder, 'system.md')
  if (!spec.resume || !existsSync(systemFile)) writeFileSync(systemFile, spec.systemText)
  const mcp = {
    mcpServers: {
      'b-aide': {
        type: 'stdio',
        command: process.execPath,
        args: [path.join(appRoot, 'dist-electron', 'mcp.js')],
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          B_AIDE_API: apiOrigin ?? 'http://127.0.0.1:47815',
          B_AIDE_SESSION: spec.sessionId,
          B_AIDE_TOKEN: spec.token,
        },
      },
    },
  }
  writeFileSync(path.join(folder, 'mcp.json'), JSON.stringify(mcp, null, 2))
  writeFileSync(path.join(folder, 'claude-settings.json'), JSON.stringify({ autoMemoryEnabled: false }, null, 2))
}

const contextOf = (u: CallUsage) => u.input + u.cacheWrite + u.cacheRead

/** Starts a run. Its events arrive as the stream comes in; `onEnd` exactly once. */
export async function startRun(spec: RunSpec, events: RunEvents): Promise<RunHandle> {
  const bin = await findClaudeCli()
  if (!bin) throw new Error('The Claude CLI wasn’t found. Set it up in Settings > Accounts.')
  if (!existsSync(path.join(appRoot, 'dist-electron', 'mcp.js'))) throw new Error('B-aide’s MCP server isn’t built: run node electron/build.mjs.')
  const folder = runFolderFor(spec.sessionId)
  prepareRunFolder(spec, folder)

  const args = [
    '-p',
    '--output-format', 'stream-json', '--verbose',
    '--system-prompt-file', path.join(folder, 'system.md'),
    '--tools', spec.builtInTools.join(','),
    '--mcp-config', path.join(folder, 'mcp.json'), '--strict-mcp-config',
    '--permission-prompts', 'none',
    '--allowedTools', [...spec.builtInTools.filter((t) => !['Read', 'Grep', 'Glob'].includes(t)), 'mcp__b-aide__*'].join(','),
    '--setting-sources', '',
    '--settings', path.join(folder, 'claude-settings.json'),
    '--disable-slash-commands',
    '--add-dir', folder,
    ...(spec.claudeMd ? ['--add-dir', spec.cwd] : []),
    ...(spec.resume ? ['--resume', spec.sessionId] : ['--session-id', spec.sessionId]),
    '--model', modelFlag(spec.model),
    '--effort', spec.effort,
    '--max-turns', String(spec.maxTurns),
  ]
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(cliEnv()).filter(([key]) => !key.startsWith('CLAUDE_') || key === 'CLAUDE_CODE_OAUTH_TOKEN')),
    DISABLE_AUTO_COMPACT: '1',
    ...(spec.noLongCache ? {} : { ENABLE_PROMPT_CACHING_1H: '1' }),
    ...(spec.claudeMd ? { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } : {}),
    ...(spec.longTools ? { MCP_TOOL_TIMEOUT: '86400000' } : {}),
  }

  const started = Date.now()
  const child = spawn(bin, args, { cwd: spec.cwd, env, windowsHide: true, detached: process.platform !== 'win32' })
  // The message goes on stdin, then stdin closes: a long first message would overflow Windows' command line
  child.stdin.end(spec.message)

  const seen = new Set<string>()
  const tail: string[] = []
  const remember = (line: string) => {
    tail.push(line)
    if (tail.length > 40) tail.shift()
  }
  let ended = false
  let stoppedByUs = false
  let rateLimited: { resetsAt?: string } | null = null
  const finish = (end: Omit<RunEnd, 'tail'>) => {
    if (ended) return
    ended = true
    killTree(child)
    events.onEnd({ ...end, tail: tail.join('\n') })
  }

  let buffer = ''
  const onLine = (line: string) => {
    let event: Record<string, any>
    try {
      event = JSON.parse(line)
    } catch {
      remember(line)
      return
    }
    switch (event.type) {
      case 'system':
        if (event.subtype === 'init') events.onInit?.({ model: String(event.model ?? ''), tools: (event.tools as string[]) ?? [] })
        return
      case 'assistant': {
        const message = event.message ?? {}
        const content = (message.content as { type: string; name?: string; text?: string }[]) ?? []
        const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('')
        const toolNames = content.filter((c) => c.type === 'tool_use').map((c) => c.name ?? '')
        for (const name of toolNames) remember(`● ${name}`)
        if (text) remember(text.slice(0, 400))
        if (!message.id || seen.has(message.id)) return
        seen.add(message.id)
        const u = message.usage ?? {}
        const usage: CallUsage = {
          input: u.input_tokens ?? 0,
          cacheWrite: u.cache_creation_input_tokens ?? 0,
          cacheRead: u.cache_read_input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          cache1h: Boolean(u.cache_creation?.ephemeral_1h_input_tokens),
        }
        events.onCall?.({ id: message.id, usage, contextTokens: contextOf(usage), tools: toolNames, text })
        return
      }
      case 'rate_limit_event': {
        const info = event.rate_limit_info ?? event
        const resetsAt = typeof info.resetsAt === 'number' ? new Date(info.resetsAt * 1000).toISOString() : info.resetsAt
        events.onRateLimit?.({ status: String(info.status ?? ''), resetsAt, utilization: info.utilization })
        noteRateLimit({ status: String(info.status ?? ''), resetsAt: resetsAt ?? null, utilization: typeof info.utilization === 'number' ? info.utilization : null, kind: info.rateLimitType ?? null })
        if (info.status && info.status !== 'allowed' && info.status !== 'allowed_warning') rateLimited = { resetsAt }
        return
      }
      case 'result': {
        const reason = String(event.terminal_reason ?? event.subtype ?? '')
        const text = String(event.result ?? event.error ?? '')
        const outcome: RunOutcome = stoppedByUs
          ? 'stopped'
          : event.subtype === 'success' && !event.is_error
            ? 'success'
            : reason === 'max_turns' || event.subtype === 'error_max_turns'
              ? 'turn-limit'
              : rateLimited || /usage limit|rate limit/i.test(text)
                ? 'usage-limit'
                : /context|prompt is too long|too many tokens/i.test(text)
                  ? 'context-full'
                  : 'crash'
        finish({ outcome, turns: Number(event.num_turns ?? 0), durationMs: Number(event.duration_ms ?? Date.now() - started), costUsd: Number(event.total_cost_usd ?? 0), text, resetsAt: rateLimited?.resetsAt, raw: event })
        return
      }
    }
  }
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line) onLine(line)
    }
  })
  child.stderr.on('data', (chunk: Buffer) => remember(chunk.toString('utf8').trim()))
  child.on('error', (error) => finish({ outcome: 'crash', turns: 0, durationMs: Date.now() - started, costUsd: 0, text: String(error) }))
  child.on('close', (code) => {
    if (buffer.trim()) onLine(buffer.trim())
    finish({ outcome: stoppedByUs ? 'stopped' : 'crash', turns: 0, durationMs: Date.now() - started, costUsd: 0, text: `The process exited (code ${code}) without a result.` })
  })

  return {
    process: child,
    stop: () => {
      stoppedByUs = true
      finish({ outcome: 'stopped', turns: seen.size, durationMs: Date.now() - started, costUsd: 0, text: 'Stopped by you.' })
    },
  }
}

const limitFile = () => path.join(configDir, 'rate-limit.json')

/**
 * Keeps the latest `rate_limit_event` any run saw in `~/.b-aide/rate-limit.json`, for Settings >
 * Limits (chunk 13). Only subscription logins send them; the CLI sends one when a run starts and
 * when the standing changes, so it's as fresh as the last run.
 */
function noteRateLimit(limit: Omit<SubscriptionLimit, 'at'>) {
  try {
    mkdirSync(configDir, { recursive: true })
    writeFileSync(limitFile(), JSON.stringify({ ...limit, at: new Date().toISOString() }, null, 2) + '\n')
  } catch {
    // A reading we couldn't keep only leaves the meter a run behind
  }
}

/** The latest subscription reading, or `null` before any run has sent one. */
export function readRateLimit(): SubscriptionLimit | null {
  try {
    return existsSync(limitFile()) ? (JSON.parse(readFileSync(limitFile(), 'utf8')) as SubscriptionLimit) : null
  } catch {
    return null
  }
}

/** One line per run in `~/.b-aide/usage.jsonl` (planning/agents.md, Measuring and tuning), with the settings in force. */
export function logRun(entry: Record<string, unknown>) {
  mkdirSync(configDir, { recursive: true })
  appendFileSync(path.join(configDir, 'usage.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
}

/** One line per call in the session's run folder. */
export function logCall(sessionId: string, entry: Record<string, unknown>) {
  const folder = runFolderFor(sessionId)
  mkdirSync(folder, { recursive: true })
  appendFileSync(path.join(folder, 'usage.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
}
