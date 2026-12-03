import { Bot, Gavel, RotateCcw, TriangleAlert } from 'lucide-react'
import { Button, FormField, SelectField, type SelectOption } from '@ui'
import { STAGE_STYLES } from '../../../components/status-pill'
import { AGENTS, connectionLabel, modelLabel, modelRef, parseModelRef, providerOf, type AgentDefinition, type AgentId, type Settings } from '../settings-model'
import { useConnections } from './accounts-section'
import { Hint, ToggleChip, useSettingsForm } from './shared'
import type { AgentUsage, UsageFlag } from '../../../../shared/api-types'
import { SAMPLE_USAGE } from '../sample-usage'
import type { SettingsSection } from '../settings-section'

const AGENT_ICONS: Record<AgentId, React.ComponentType<{ className?: string }>> = {
  dialogue: STAGE_STYLES.dialogue.icon,
  scoping: STAGE_STYLES.scoping.icon,
  build: STAGE_STYLES.building.icon,
  review: STAGE_STYLES.reviewing.icon,
  legislator: Gavel,
}

const turnsValidation = (value: unknown) => (/^\d+$/.test(String(value)) ? undefined : ['A whole number'])

export function AgentsSection() {
  return (
    <div className="flex flex-col gap-4">
      {AGENTS.map((agent) => (
        <AgentRow key={agent.id} agent={agent} />
      ))}
      <ComingBack />
      <Hint>
        Changes apply to new sessions. Running sessions, and sessions resumed later, keep what they started with. The figures under each setting
        come from the runs made with it; every run records what it ran with, so after a change they start again, with the old figures on a
        Before line.
      </Hint>
    </div>
  )
}

/** Why `agent` can't run with its chosen model, or `null` if it can. */
function useAgentProblem(agentId: AgentId): string | null {
  const { form } = useSettingsForm()
  const connections = useConnections()
  const parsed = parseModelRef(form.agents[agentId].model)
  if (!parsed) return 'No model chosen.'
  if (!connections.some((c) => c.id === parsed.connection)) return `${connectionLabel(parsed.connection)} isn't connected.`
  return null
}

function AgentRow({ agent }: { agent: AgentDefinition }) {
  const { form, setFormField } = useSettingsForm()
  const connections = useConnections()
  const settings = form.agents[agent.id]
  const problem = useAgentProblem(agent.id)
  const Icon = AGENT_ICONS[agent.id]
  // TEMPORARY: sample evidence until the API reads ~/.b-aide/usage.jsonl
  const usage = SAMPLE_USAGE[agent.id]
  // Coming-back flags show on the Coming back card, where its settings are
  const flagCount = usage.flags.filter((flag) => flag.setting !== 'comingBack').length

  const modelOptions: SelectOption[] = connections.flatMap((c) =>
    providerOf(c.provider).models.map((m) => ({ label: `${m.label} · ${connectionLabel(c.id)}`, value: modelRef(c.id, m.id) })),
  )
  // Keep a disconnected choice visible in the list, so the select shows what's actually set
  if (!modelOptions.some((o) => o.value === settings.model))
    modelOptions.unshift({ label: `${modelLabel(settings.model)} (not connected)`, value: settings.model })

  const efforts = parseModelRef(settings.model)?.provider.efforts ?? []
  const isDefault = JSON.stringify(settings) === JSON.stringify(agent.defaults)
  const base = `agents.${agent.id}` as const

  const setTool = (tool: string, on: boolean) =>
    setFormField(`${base}.tools`, on ? [...settings.tools, tool] : settings.tools.filter((t) => t !== tool))

  return (
    <div className={`rounded-xl border p-4 flex flex-col gap-3 ${problem ? 'border-error' : 'border-trim'}`}>
      <div className="flex flex-row items-center gap-2">
        <Icon className="h-4 w-4" />
        <h3 className="font-medium">{agent.label}</h3>
        {flagCount > 0 && (
          <span className="flex flex-row items-center gap-1 rounded-full border border-warning/60 px-2 text-xs text-warning" title="Settings whose evidence looks off">
            <TriangleAlert className="h-3 w-3" />
            {flagCount} to look at
          </span>
        )}
        <div className="flex-1" />
        {!isDefault && (
          <Button onClick={() => setFormField(base, agent.defaults)} className="gap-1.5 text-xs">
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </Button>
        )}
      </div>

      {problem && (
        <p className="flex flex-row items-center gap-2 text-sm text-error">
          <TriangleAlert className="h-4 w-4 shrink-0" />
          {problem} {agent.label} can't run until you connect it or choose another model.
        </p>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="sm:flex-[2] min-w-0 flex">
          <SelectField<Settings> fieldName={`${base}.model`} label="Model" options={modelOptions} className="p-2" />
        </div>
        <div className="sm:flex-1 min-w-0 flex">
          <SelectField<Settings>
            fieldName={`${base}.effort`}
            label="Effort"
            options={efforts}
            placeholder={efforts.length ? undefined : 'Choose a model'}
            className="p-2"
          />
        </div>
      </div>
      <RunsEvidence usage={usage} />

      <div className="flex flex-col sm:flex-row gap-3">
        {agent.perLabel ? (
          <>
            <FormField<Settings> fieldName={`${base}.maxTurns.base`} type="number" min={0} label="Base turns" className="p-2" validation={turnsValidation} />
            <FormField<Settings>
              fieldName={`${base}.maxTurns.per`}
              type="number"
              min={0}
              label={`Turns per ${agent.perLabel}`}
              className="p-2"
              validation={turnsValidation}
            />
            <FormField<Settings> fieldName={`${base}.maxTurns.cap`} type="number" min={1} label="Turn cap" className="p-2" validation={turnsValidation} />
          </>
        ) : (
          <div className="sm:max-w-48">
            <FormField<Settings>
              fieldName={`${base}.maxTurns.base`}
              type="number"
              min={1}
              label="Turns per run"
              className="p-2"
              validation={turnsValidation}
            />
          </div>
        )}
      </div>
      <TurnsEvidence usage={usage} />

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Tools</span>
        <div className="flex flex-row flex-wrap gap-2">
          {agent.requiredTools.map((tool) => (
            <ToggleChip key={tool} label={tool} checked locked title={`${agent.label} needs ${tool}`} />
          ))}
          {agent.optionalTools.map((tool) => (
            <ToggleChip key={tool} label={tool} checked={settings.tools.includes(tool)} onChange={(on) => setTool(tool, on)} />
          ))}
        </div>
      </div>
    </div>
  )
}

/** Fewer runs than this and code flags nothing: the figures are shown, but they don't say much yet. */
const FEW_RUNS = 10

const money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' })
const kTokens = (n: number) => `${Math.round(n / 1000)}K`

/** "39 succeeded, 2 hit the turn limit, 1 stopped": only the outcomes that happened. */
function outcomesText(o: AgentUsage['outcomes']) {
  const parts: [number, string][] = [
    [o.success, 'succeeded'],
    [o.turnLimit, 'hit the turn limit'],
    [o.crash, 'crashed'],
    [o.contextFull, 'filled the context'],
    [o.usageLimit, 'paused on the usage limit'],
    [o.stopped, 'stopped by you'],
  ]
  return parts
    .filter(([n]) => n > 0)
    .map(([n, text]) => `${n} ${text}`)
    .join(', ')
}

/** Code's flags for one setting: what it saw, and what to consider. */
function Flags({ flags }: { flags: UsageFlag[] }) {
  return flags.map((flag) => (
    <p key={flag.text} className="flex flex-row items-start gap-1.5 text-xs text-warning">
      <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
      {flag.text}
    </p>
  ))
}

/**
 * Under Model and Effort: how the runs made with them went (count, cost, startup context,
 * outcomes), then the Before line for the settings they replaced, then model flags.
 */
function RunsEvidence({ usage }: { usage: AgentUsage }) {
  if (usage.runs === 0) return <Hint>No runs yet with these settings.</Hint>
  return (
    <div className="-mt-1 flex flex-col gap-0.5 px-2">
      <Hint>
        {usage.runs} run{usage.runs === 1 ? '' : 's'} {usage.since ? `since ${day.format(new Date(usage.since))}` : 'so far'} · {money.format(usage.costUsd.median)} a run
        (median), {money.format(usage.costUsd.total)} in all · starts with {kTokens(usage.startupTokens)} context · {outcomesText(usage.outcomes)}
        {usage.runs < FEW_RUNS && ' · too few runs to judge yet'}
      </Hint>
      {usage.before && (
        <Hint>
          Before ({usage.before.settings}): {usage.before.runs} runs · {money.format(usage.before.costMedianUsd)} a run · 90% within {usage.before.p90Turns} turns
          {usage.before.hitLimit > 0 && ` · ${usage.before.hitLimit} hit the limit`}
        </Hint>
      )}
      <Flags flags={usage.flags.filter((flag) => flag.setting === 'model')} />
    </div>
  )
}

/** Under the turn limit: the turns runs used against the limit they had, and runs that hit it. */
function TurnsEvidence({ usage }: { usage: AgentUsage }) {
  if (usage.runs === 0) return null
  const { median, p90, limit, hitLimit } = usage.turns
  return (
    <div className="-mt-1 flex flex-col gap-0.5 px-2">
      <Hint>
        Turns used: median {median}, 90% within {p90}, of a typical limit of {limit} · {hitLimit === 0 ? 'none hit it' : `${hitLimit} hit it`}
      </Hint>
      <Flags flags={usage.flags.filter((flag) => flag.setting === 'maxTurns')} />
    </div>
  )
}

/**
 * The coming-back thresholds, one pair for every agent (planning/agents.md, Coming back), beside
 * how each agent's returns went: started fresh, resumed warm (with its cache hits), resumed
 * small, or Retry. They split per agent only if the evidence says so.
 */
function ComingBack() {
  const agents = AGENTS.map((agent) => ({ agent, usage: SAMPLE_USAGE[agent.id] }))
  const flags = agents.flatMap(({ usage }) => usage.flags.filter((flag) => flag.setting === 'comingBack'))
  return (
    <div className={`rounded-xl border p-4 flex flex-col gap-3 ${flags.length ? 'border-warning/60' : 'border-trim'}`}>
      <div className="flex flex-row items-center gap-2">
        <h3 className="font-medium">Coming back</h3>
        {flags.length > 0 && (
          <span className="flex flex-row items-center gap-1 rounded-full border border-warning/60 px-2 text-xs text-warning">
            <TriangleAlert className="h-3 w-3" />
            {flags.length} to look at
          </span>
        )}
      </div>
      <Hint>When a session comes back after a wait: resumed while its cache is warm, resumed when it's small, and started fresh otherwise.</Hint>
      <div className="flex flex-col sm:flex-row gap-3">
        <FormField<Settings> fieldName="comingBack.warmMinutes" type="number" min={1} label="Warm minutes" className="p-2" validation={turnsValidation} />
        <FormField<Settings> fieldName="comingBack.smallTokens" type="number" min={0} label="Small tokens" className="p-2" validation={turnsValidation} />
      </div>
      <table className="text-xs">
        <thead className="text-text-muted">
          <tr className="text-left">
            <th className="py-1 pr-3 font-normal">Agent</th>
            <th className="py-1 pr-3 font-normal">Fresh</th>
            <th className="py-1 pr-3 font-normal">Warm (cache hits)</th>
            <th className="py-1 pr-3 font-normal">Small</th>
            <th className="py-1 font-normal">Retry</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {agents.map(({ agent, usage: { comingBack: c } }) => (
            <tr key={agent.id} className="border-t border-trim">
              <td className="py-1 pr-3">{agent.label}</td>
              <td className="py-1 pr-3">{c.fresh}</td>
              <td className={`py-1 pr-3 ${c.warmHits < c.warm ? 'text-warning' : ''}`}>
                {c.warm} ({c.warm === 0 ? '–' : `${c.warmHits}`})
              </td>
              <td className="py-1 pr-3">{c.small}</td>
              <td className="py-1">{c.retry}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Flags flags={flags} />
    </div>
  )
}

export const agentsSection: SettingsSection = {
  id: 'agents',
  label: 'Agents',
  icon: Bot,
  description:
    "The model, effort, turn limit and tools each agent runs with, each beside how runs with it went. B-aide flags a setting whose figures look off; you decide. MCP servers from a project's .mcp.json will be listed with each agent's tools.",
  Component: AgentsSection,
}
