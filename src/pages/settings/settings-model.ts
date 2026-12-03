import type { SelectOption } from '@ui'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { AuthMethod, ConnectionId, ProviderId } from '../../../shared/settings'

export * from '../../../shared/settings'


export const THEME_OPTIONS: SelectOption[] = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
]

// ---- Accounts ----

export type Provider = {
  id: ProviderId
  label: string
  /** The agent runtime B-aide drives for this provider; `null` while there's none. */
  runtime: string | null
  methods: AuthMethod[]
  /** Whether B-aide can run agents through it yet (planning/settings.md, Accounts). */
  available: boolean
  models: { id: string; label: string }[]
  efforts: SelectOption[]
}

const CLAUDE_EFFORTS: SelectOption[] = [
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' },
  { label: 'Extra high', value: 'xhigh' },
  { label: 'Max', value: 'max' },
]

export const PROVIDERS: Provider[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    runtime: 'Claude Code',
    methods: ['subscription', 'apiKey'],
    available: true,
    models: [
      { id: 'fable', label: 'Fable 5.2' },
      { id: 'opus', label: 'Opus 5.5' },
      { id: 'sonnet', label: 'Sonnet 5.5' },
      { id: 'haiku', label: 'Haiku 5.5' },
    ],
    efforts: CLAUDE_EFFORTS,
  },
  { id: 'openai', label: 'OpenAI', runtime: 'Codex CLI', methods: ['subscription', 'apiKey'], available: false, models: [], efforts: [] },
  { id: 'google', label: 'Google', runtime: 'Gemini CLI', methods: ['subscription', 'apiKey'], available: false, models: [], efforts: [] },
  { id: 'xai', label: 'xAI', runtime: null, methods: ['apiKey'], available: false, models: [], efforts: [] },
]

export const METHOD_LABELS: Record<AuthMethod, string> = { subscription: 'Subscription', apiKey: 'API key' }

export const providerOf = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)!

export const connectionLabel = (id: ConnectionId) => {
  const [provider, method] = id.split('.') as [ProviderId, AuthMethod]
  return `${providerOf(provider).label} ${method === 'apiKey' ? 'API key' : 'subscription'}`
}

export function parseModelRef(ref: string): { connection: ConnectionId; provider: Provider; model: string } | null {
  const [connection, model] = ref.split('/') as [ConnectionId | undefined, string | undefined]
  const providerId = connection?.split('.')[0] as ProviderId | undefined
  const provider = PROVIDERS.find((p) => p.id === providerId)
  if (!connection || !model || !provider) return null
  return { connection, provider, model }
}

export const modelLabel = (ref: string) => {
  const parsed = parseModelRef(ref)
  if (!parsed) return ref
  const name = parsed.provider.models.find((m) => m.id === parsed.model)?.label ?? parsed.model
  return `${name} · ${connectionLabel(parsed.connection)}`
}

// ---- Keybinds ----

const CODE_KEYS: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Space: 'Space',
}

/**
 * A key press as a binding string (`Ctrl+Shift+Tab`), or `null` for a lone modifier. Letters,
 * digits and punctuation are named by physical key, so Shift+1 is `Shift+1`, not `Shift+!`.
 * Ctrl and Cmd both count as `Ctrl`.
 */
export function keysFromEvent(e: KeyboardEvent | ReactKeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null
  const key = /^Key[A-Z]$/.test(e.code)
    ? e.code.slice(3)
    : /^Digit\d$/.test(e.code)
      ? e.code.slice(5)
      : (CODE_KEYS[e.code] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key))
  return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+')
}

