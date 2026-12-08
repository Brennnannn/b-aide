/**
 * B-aide's settings (planning/settings.md): the types, every agent's defaults and the merge over
 * them, shared by the Settings page and the local API, which launches agents with them. Saved in
 * `~/.b-aide/config.json` as only what differs from these defaults. No Node or DOM imports.
 */

/**
 * B-aide's settings as the Settings page holds them (planning/settings.md). Number fields are
 * kept as the strings their inputs produce; a blank spend cap means "off".
 */
export type Settings = {
  theme: ThemeSetting
  projects: ProjectSettings[]
  escalateAfter: string
  /** API-key connections. The subscription connection comes from the CLI's live sign-in, not from here. */
  connections: Connection[]
  agents: Record<AgentId, AgentSettings>
  /** When a session coming back after a wait is resumed rather than started fresh (planning/agents.md, Coming back). */
  comingBack: { warmMinutes: string; smallTokens: string }
  limits: { dailySpendUsd: string; endeavorSpendUsd: string }
  keybinds: Record<KeybindAction, string>
  /** Prompt overrides by prompt name; a prompt with no entry uses its default. */
  prompts: Record<string, string>
  notify: { inApp: boolean; os: boolean; sound: boolean; soundFile: string }
  data: { logRetentionDays: string }
}

export type ThemeSetting = 'system' | 'light' | 'dark'

/**
 * A project B-aide works in. `path` and `completeBranch` are about this machine and live in
 * `~/.b-aide/config.json`; an edited `setupCommand` is about the project and is committed to
 * `b-aide/settings.json` on the complete branch (planning/language.md, Setting up a repo).
 */
export type ProjectSettings = {
  path: string
  name: string
  /** The branch you sign off into. `''` means the folder's checked-out branch. */
  completeBranch: string
  /** `''` means the command suggested from the lockfiles. */
  setupCommand: string
  /** One glob per line. */
  ignoredPaths: string
}

export const emptyProject = (): ProjectSettings => ({
  path: '',
  name: '',
  completeBranch: '',
  setupCommand: '',
  ignoredPaths: '',
})

export type ProviderId = 'anthropic' | 'openai' | 'google' | 'xai'
export type AuthMethod = 'subscription' | 'apiKey'

/** One connection per provider and sign-in method, so its ID is `<provider>.<method>`. */
export type ConnectionId = `${ProviderId}.${AuthMethod}`

/** `account` is what the UI may show: an email, or `••••` and a key's last four characters. */
export type Connection = { id: ConnectionId; provider: ProviderId; method: AuthMethod; account: string }

/** An agent's model is `<connection>/<model>`: the model says which connection pays for it. */
export const modelRef = (connection: ConnectionId, model: string) => `${connection}/${model}`

/** The models each provider offers, by the ID a model reference names. Empty while B-aide can't run it. */
export const PROVIDER_MODELS: Record<ProviderId, { id: string; label: string }[]> = {
  anthropic: [
    { id: 'fable', label: 'Fable 5.2' },
    { id: 'opus', label: 'Opus 5.5' },
    { id: 'sonnet', label: 'Sonnet 5.5' },
    { id: 'haiku', label: 'Haiku 5.5' },
  ],
  openai: [],
  google: [],
  xai: [],
}

/** The effort levels each provider takes. */
export const PROVIDER_EFFORTS: Record<ProviderId, { id: string; label: string }[]> = {
  anthropic: [
    { id: 'low', label: 'Low' },
    { id: 'medium', label: 'Medium' },
    { id: 'high', label: 'High' },
    { id: 'xhigh', label: 'Extra high' },
    { id: 'max', label: 'Max' },
  ],
  openai: [],
  google: [],
  xai: [],
}

/** What's wrong with a model reference (`anthropic.subscription/opus`), or `null` when it names a model that exists. */
export function modelRefProblem(ref: string): string | null {
  const [connection, model, extra] = ref.split('/')
  const [provider, method] = (connection ?? '').split('.') as [ProviderId, AuthMethod]
  if (!connection || !model || extra !== undefined) return `\`${ref}\` isn't a model: write \`<provider>.<subscription|apiKey>/<model>\`, e.g. \`${DEFAULT_MODEL}\`.`
  if (!(provider in PROVIDER_MODELS)) return `No provider \`${provider}\`.`
  if (method !== 'subscription' && method !== 'apiKey') return `\`${connection}\` isn't a connection: use \`${provider}.subscription\` or \`${provider}.apiKey\`.`
  const models = PROVIDER_MODELS[provider]
  if (!models.some((m) => m.id === model)) return models.length ? `${provider} has no model \`${model}\` (it has ${models.map((m) => m.id).join(', ')}).` : `B-aide can't run ${provider} models yet.`
  return null
}

// ---- Agents ----

/**
 * The agents configured here: only the two that edit configuration, since every pipe carries its
 * own model, effort and turn limit in its file (planning/conceptual/pipeline.md, What a pipe holds).
 */
export type AgentId = 'legislator' | 'plumber'

/**
 * `maxTurns` is the per-run formula `base + per × count`, capped at `cap` (planning/agents.md).
 * `tools` holds the optional built-ins switched on; required ones are always on.
 */
export type AgentSettings = {
  model: string
  effort: string
  maxTurns: { base: string; per: string; cap: string }
  tools: string[]
}

export type AgentDefinition = {
  id: AgentId
  label: string
  /** What the turn limit grows with, or `null` for a flat limit. */
  perLabel: string | null
  requiredTools: string[]
  optionalTools: string[]
  defaults: AgentSettings
}

export const DEFAULT_MODEL = 'anthropic.subscription/opus'
const agent = (effort: string, base: number, per: number, cap: number): AgentSettings => ({
  model: DEFAULT_MODEL,
  effort,
  maxTurns: { base: String(base), per: String(per), cap: String(cap) },
  tools: [],
})

/** The legislator (planning/agents.md) and the plumber (planning/conceptual/pipeline.md, The plumber). */
export const AGENTS: AgentDefinition[] = [
  {
    id: 'legislator',
    label: 'Legislator',
    perLabel: null,
    requiredTools: ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'],
    optionalTools: [],
    defaults: agent('high', 40, 0, 40),
  },
  {
    id: 'plumber',
    label: 'Plumber',
    perLabel: null,
    requiredTools: ['Read', 'Grep', 'Glob'],
    optionalTools: [],
    defaults: agent('high', 40, 0, 40),
  },
]

// ---- Keybinds ----

export type KeybindAction = 'toggleMap' | 'fitMap' | 'rules' | 'endeavors' | 'settings' | 'firstChild' | 'parent' | 'terminal' | 'history'

export type KeybindDefinition = { action: KeybindAction; label: string; scope: string; defaultKeys: string }

export const KEYBINDS: KeybindDefinition[] = [
  { action: 'toggleMap', label: 'Toggle map', scope: 'Global', defaultKeys: 'Ctrl+M' },
  { action: 'fitMap', label: 'Fit whole map in view', scope: 'Map focused', defaultKeys: 'Shift+1' },
  { action: 'rules', label: 'Rules', scope: 'Global', defaultKeys: 'Ctrl+R' },
  { action: 'endeavors', label: 'Endeavors', scope: 'Global', defaultKeys: 'Ctrl+E' },
  { action: 'settings', label: 'Settings', scope: 'Global', defaultKeys: 'Ctrl+,' },
  { action: 'firstChild', label: 'First child', scope: 'Endeavors pane focused', defaultKeys: 'Ctrl+Tab' },
  { action: 'parent', label: 'Parent', scope: 'Endeavors pane focused', defaultKeys: 'Ctrl+Shift+Tab' },
  { action: 'terminal', label: 'Terminal', scope: 'Global', defaultKeys: 'Ctrl+`' },
  { action: 'history', label: 'Notification history', scope: 'Global', defaultKeys: 'Ctrl+H' },
]

// ---- Defaults ----

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  projects: [],
  escalateAfter: '3',
  connections: [],
  agents: Object.fromEntries(AGENTS.map((a) => [a.id, a.defaults])) as Record<AgentId, AgentSettings>,
  comingBack: { warmMinutes: '55', smallTokens: '30000' },
  limits: { dailySpendUsd: '', endeavorSpendUsd: '' },
  keybinds: Object.fromEntries(KEYBINDS.map((k) => [k.action, k.defaultKeys])) as Record<KeybindAction, string>,
  prompts: {},
  notify: { inApp: true, os: true, sound: false, soundFile: '' },
  data: { logRetentionDays: '30' },
}

/** Saved settings laid over the defaults, so a setting added later gets its default. */
export function withDefaults(saved: Partial<Settings>): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    // Older saves had `defaultBranch` in place of `completeBranch`
    projects: (saved.projects ?? []).map(({ defaultBranch: _, ...project }: ProjectSettings & { defaultBranch?: string }) => ({ ...emptyProject(), ...project })),
    // Older saves had settings for Dialogue, scoping, build and review, which pipes carry now
    agents: Object.fromEntries(
      AGENTS.map((a) => [a.id, { ...a.defaults, ...saved.agents?.[a.id], maxTurns: { ...a.defaults.maxTurns, ...saved.agents?.[a.id]?.maxTurns } }]),
    ) as Record<AgentId, AgentSettings>,
    // Older saves had `maxConcurrentSessions` (removed 2026-12-03: nothing queues)
    limits: (({ maxConcurrentSessions: _, ...limits }: Partial<Settings['limits']> & { maxConcurrentSessions?: string }) => ({ ...DEFAULT_SETTINGS.limits, ...limits }))(saved.limits ?? {}),
    comingBack: { ...DEFAULT_SETTINGS.comingBack, ...saved.comingBack },
    keybinds: { ...DEFAULT_SETTINGS.keybinds, ...saved.keybinds },
    notify: { ...DEFAULT_SETTINGS.notify, ...saved.notify },
    data: { ...DEFAULT_SETTINGS.data, ...saved.data },
  }
}

/**
 * What `~/.b-aide/config.json` keeps: only what differs from the defaults, so an improved default
 * in a later version reaches everyone who never chose (planning/agents.md, Measuring and tuning).
 * Objects are compared key by key; arrays and other values whole.
 */
export function pruneDefaults(settings: Settings): Partial<Settings> {
  const prune = (value: unknown, base: unknown): unknown => {
    if (value && base && typeof value === 'object' && typeof base === 'object' && !Array.isArray(value) && !Array.isArray(base)) {
      const out: Record<string, unknown> = {}
      for (const [key, v] of Object.entries(value)) {
        const pruned = prune(v, (base as Record<string, unknown>)[key])
        if (pruned !== undefined) out[key] = pruned
      }
      return Object.keys(out).length ? out : undefined
    }
    return JSON.stringify(value) === JSON.stringify(base) ? undefined : value
  }
  return (prune(settings, DEFAULT_SETTINGS) ?? {}) as Partial<Settings>
}
