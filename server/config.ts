import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { withDefaults, type ProjectSettings, type Settings } from '../shared/settings'

const RECENT_LIMIT = 5

export type BAideConfig = {
  /** The project folder B-aide works in; its `.env` is the one that's read. */
  projectDir?: string
  /** Last few project folders chosen, newest first (includes `projectDir`). */
  recentDirs?: string[]
  /** Every project folder ever added, in the order they were added. Never trimmed. */
  projects?: string[]
  /** The Settings page's settings, only what differs from the defaults (`pruneDefaults`). */
  settings?: Partial<Settings>
}

/** B-aide's own folder; `B_AIDE_HOME` moves it (a scratch home for trying the app without your real projects). */
export const configDir = process.env.B_AIDE_HOME || path.join(homedir(), '.b-aide')
const configFile = path.join(configDir, 'config.json')

// The app was called Monteverdi; carry its settings folder over the first time B-aide runs.
const legacyConfigDir = path.join(homedir(), '.monteverdi')
if (!existsSync(configDir) && existsSync(legacyConfigDir)) {
  try {
    renameSync(legacyConfigDir, configDir)
  } catch {
    // Left in place (e.g. locked); setup will just ask for the project folder again
  }
}

export function readConfig(): BAideConfig {
  let config: BAideConfig
  try {
    config = JSON.parse(readFileSync(configFile, 'utf8')) as BAideConfig
  } catch {
    return {}
  }
  // Configs written before `projects` existed: seed it from the folders already chosen
  config.projects ??= [...new Set([...(config.recentDirs ?? []).slice().reverse(), ...(config.projectDir ? [config.projectDir] : [])])]
  return config
}

export function writeConfig(config: BAideConfig) {
  writeJsonAtomic(configFile, config)
}

/** Writes JSON whole: to a temp file, then a rename, so a crash never leaves half a file. */
export function writeJsonAtomic(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n')
  renameSync(temp, file)
}

/** Settings with every default filled in. */
export function readSettings(): Settings {
  return withDefaults(readConfig().settings ?? {})
}

export function writeSettings(settings: Partial<Settings>) {
  writeConfig({ ...readConfig(), settings })
}

/** A project's settings, matched on its folder (case-insensitively on Windows). */
export function projectSettings(dir: string): ProjectSettings | null {
  const want = normalizeDir(dir)
  return readSettings().projects.find((p) => p.path && normalizeDir(p.path) === want) ?? null
}

export const normalizeDir = (dir: string) => {
  const resolved = path.resolve(dir).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/**
 * A short, stable name for a project folder, for paths under `~/.b-aide/` (worktrees, state):
 * two projects can both have a root `checkout`, and paths must stay short for MAX_PATH.
 */
export function projectKey(dir: string) {
  return createHash('sha1').update(normalizeDir(dir)).digest('hex').slice(0, 8)
}

/** Points B-aide at `dir`, moves it to the front of the recent list, and adds it to the known projects. */
export function setProjectDir(dir: string) {
  const config = readConfig()
  const recentDirs = [dir, ...(config.recentDirs ?? []).filter((recent) => recent !== dir)].slice(0, RECENT_LIMIT)
  const projects = (config.projects ?? []).includes(dir) ? config.projects : [...(config.projects ?? []), dir]
  writeConfig({ ...config, projectDir: dir, recentDirs, projects })
}

export function isDirectory(dir: string) {
  try {
    return statSync(dir).isDirectory()
  } catch {
    return false
  }
}

export function hasEnvFile(dir: string) {
  return existsSync(path.join(dir, '.env'))
}
