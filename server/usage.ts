import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { AgentUsage, UsageView } from '../shared/api-types'
import { configDir, isDirectory, readSettings } from './config'
import { readCatalog } from './pipeline/catalog'
import { pipeLooks } from './pipes/store'

/**
 * Settings > Agents' evidence, read from `~/.b-aide/usage.jsonl` (planning/agents.md, Measuring and tuning;
 * chunk 11, decided 2026-12-10: real figures). One line per run, with the settings it ran with.
 * The legislator and the plumber are keyed by agent; each pipe by project and pipe ID, so a
 * renamed pipe keeps its history. Runs with the current model and effort are the figures; runs
 * with the settings before them are the Before line. Code raises no flags yet.
 */

type Entry = {
  at: string
  project?: string
  agent: string
  pipe?: string
  how?: string
  outcome?: string
  turns?: number
  maxTurns?: number
  sessionCostUsd?: number
  usage?: Record<string, { costUSD?: number }> | null
  startupTokens?: number
  settings?: { model?: string; effort?: string }
}

function readLog(): Entry[] {
  const file = path.join(configDir, 'usage.jsonl')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        return line.trim() ? [JSON.parse(line) as Entry] : []
      } catch {
        return []
      }
    })
}

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor((s.length - 1) / 2)]!
}
const p90 = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(xs.length * 0.9) - 1)]! : 0)

/** A run's own cost: the models' usage since its last result, else the session's. */
const costOf = (e: Entry) => {
  const parts = Object.values(e.usage ?? {}).map((u) => u?.costUSD ?? 0)
  return parts.length ? parts.reduce((a, b) => a + b, 0) : (e.sessionCostUsd ?? 0)
}

/** The figures for one agent's or pipe's runs, current settings `model`/`effort`. */
export function usageOf(label: string, entries: Entry[], model: string, effort: string): AgentUsage {
  const sorted = [...entries].sort((a, b) => a.at.localeCompare(b.at))
  const current = (e: Entry) => e.settings?.model === model && e.settings?.effort === effort
  const now = sorted.filter(current)
  const older = sorted.filter((e) => !current(e))
  const count = (o: string) => now.filter((e) => e.outcome === o).length
  const hits = (es: Entry[]) => es.filter((e) => e.outcome === 'turn-limit').length
  const last = older[older.length - 1]
  const beforeRuns = last ? older.filter((e) => e.settings?.model === last.settings?.model && e.settings?.effort === last.settings?.effort) : []
  return {
    agent: label,
    since: older.length && now.length ? now[0]!.at : null,
    runs: now.length,
    turns: { median: median(now.map((e) => e.turns ?? 0)), p90: p90(now.map((e) => e.turns ?? 0)), limit: median(now.map((e) => e.maxTurns ?? 0)), hitLimit: hits(now) },
    costUsd: { median: median(now.map(costOf)), total: now.reduce((n, e) => n + costOf(e), 0) },
    startupTokens: median(now.map((e) => e.startupTokens ?? 0).filter((n) => n > 0)),
    outcomes: { success: count('success'), turnLimit: count('turn-limit'), crash: count('crash'), contextFull: count('context-full'), usageLimit: count('usage-limit'), stopped: count('stopped') },
    comingBack: {
      fresh: now.filter((e) => e.how === 'fresh').length,
      // The log doesn't tell warm from small yet: every resume counts as warm
      warm: now.filter((e) => e.how === 'resumed').length,
      warmHits: now.filter((e) => e.how === 'resumed').length,
      small: 0,
      retry: now.filter((e) => e.how === 'retry').length,
    },
    ...(beforeRuns.length
      ? { before: { settings: `${last!.settings?.model ?? '?'}, ${last!.settings?.effort ?? '?'}`, runs: beforeRuns.length, costMedianUsd: median(beforeRuns.map(costOf)), p90Turns: p90(beforeRuns.map((e) => e.turns ?? 0)), hitLimit: hits(beforeRuns) } }
      : {}),
    flags: [],
  }
}

/** Every card's figures: the legislator and the plumber, then each project's pipes. */
export async function usageView(): Promise<UsageView> {
  const log = readLog()
  const settings = readSettings()
  const agents = {
    legislator: usageOf('legislator', log.filter((e) => e.agent === 'legislator'), settings.agents.legislator.model, settings.agents.legislator.effort),
    plumber: usageOf('plumber', log.filter((e) => e.agent === 'plumber'), settings.agents.plumber.model, settings.agents.plumber.effort),
  }
  const projects: UsageView['projects'] = []
  for (const project of settings.projects) {
    if (!project.path || !isDirectory(project.path)) continue
    const catalog = await readCatalog(project.path).catch(() => null)
    if (!catalog?.commit) continue
    const looks = await pipeLooks(project.path).catch(() => ({}) as Awaited<ReturnType<typeof pipeLooks>>)
    const pipes = catalog.pipes.map((pipe) => {
      const runs = log.filter((e) => e.agent === 'pipe' && e.pipe === pipe.id && e.project && path.resolve(e.project) === path.resolve(project.path))
      const model = pipe.kind === 'mechanical' ? '' : pipe.model
      const effort = pipe.kind === 'mechanical' ? '' : pipe.effort
      return {
        id: pipe.id,
        name: pipe.name,
        kind: pipe.kind,
        model,
        effort,
        maxTurns: pipe.kind === 'mechanical' ? null : pipe.maxTurns,
        color: pipe.color,
        icon: looks[pipe.id]?.icon ?? null,
        usage: pipe.kind === 'mechanical' ? null : usageOf(pipe.id, runs, model, effort),
      }
    })
    projects.push({ project: project.path, label: path.basename(project.path), pipes })
  }
  return { agents, projects }
}
