import { Bot, Gavel, Search, Terminal } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Card, Frame, useHeaderBumpCtx } from '@ui'
import type { RuleList, RuleSummary } from '../../../shared/api-types'
import { api } from '../../lib/api'
import { useAppEvents } from '../../lib/app-events'
import { useStatus } from '../../lib/status-context'
import { useRulesWhere, type RulesWhere } from './rules-nav'

/** `/rules`: the first project's rules, or yours when there's no project. */
export function RulesIndex() {
  const { status } = useStatus()
  if (!status) return null
  const first = status.projects[0]
  return <Navigate to={first ? `/rules/project/${encodeURIComponent(first.name)}` : '/rules/user'} replace />
}

/** A scope's rules as the API lists them, refetched when they change. */
export function useRuleList(scope: string) {
  const [list, setList] = useState<RuleList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    api
      .rules(scope)
      .then((next) => {
        setList(next)
        setError(null)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [scope])
  useEffect(load, [load])
  useAppEvents((event) => {
    if ((event.type === 'rules' && event.scope === scope) || (event.type === 'project' && event.project === scope)) load()
  })
  return { list, error }
}

/**
 * A project's rules, or yours (`/rules/project/:project`, `/rules/user`): every rule with the
 * pipes it's on, and Unattached at the end (pipeline.md, Where rules live: unattached is worked
 * out, not stored). Search matches name and description.
 */
export function RulesPage() {
  const where = useRulesWhere()
  if (where === undefined) return null
  if (where === null) return <Navigate to="/rules" replace />
  return <RuleListView key={where.scope} where={where} />
}

function RuleListView({ where }: { where: RulesWhere }) {
  const headerBump = useHeaderBumpCtx(true)
  const { list, error } = useRuleList(where.scope)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const rules = (list?.rules ?? []).filter((r) => !needle || r.name.includes(needle) || r.description.toLowerCase().includes(needle))
  const attached = rules.filter((r) => r.pipes.length)
  const unattached = rules.filter((r) => !r.pipes.length)

  return (
    <Frame format="cornered-end" className={`gap-4 ${headerBump}`}>
      <div className="flex flex-row items-center gap-4">
        <h1 className="text-2xl font-semibold truncate">{where.label}</h1>
        <div className="relative w-full max-w-sm ml-auto">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted h-4 w-4" />
          <input
            type="search"
            placeholder="Search rules..."
            className="w-full pl-9 pr-3 py-2 border border-trim rounded-lg focus:outline-none focus:ring-1 focus:ring-primary bg-background text-text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-6">
        {error && <p className="text-error">{error}</p>}
        {list?.problem && <p className="text-text-muted">{list.problem}</p>}
        {(list?.newChanges.length ?? 0) > 0 && (
          <Section title="New rules being drafted">
            {list!.newChanges.map((c) => (
              <Link key={c.id} to={`${where.base}/new?change=${c.id}`}>
                <Card className="flex flex-col gap-2 p-4 h-full border border-warning/50 hover:bg-hover-1">
                  <span className="font-medium">{c.name}</span>
                  <OpenChange />
                </Card>
              </Link>
            ))}
          </Section>
        )}
        {list && rules.length === 0 && <p className="text-text-muted">{needle ? `No rules match “${query.trim()}”.` : 'No rules yet. Create New starts one with the legislator.'}</p>}
        {attached.length > 0 && (
          <Section title="On pipes">
            {attached.map((rule) => (
              <RuleCard key={rule.name} rule={rule} link={`${where.base}/${encodeURIComponent(rule.name)}`} />
            ))}
          </Section>
        )}
        {unattached.length > 0 && (
          <Section title="Unattached" hint={where.scope === 'user' ? 'On no pipe of any project.' : 'On no pipe: kept, waiting for one to list it.'}>
            {unattached.map((rule) => (
              <RuleCard key={rule.name} rule={rule} link={`${where.base}/${encodeURIComponent(rule.name)}`} />
            ))}
          </Section>
        )}
      </div>
    </Frame>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-text-muted">
        {title}
        {hint && <span className="ml-2 normal-case tracking-normal font-normal">{hint}</span>}
      </h2>
      <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">{children}</div>
    </section>
  )
}

const OpenChange = () => (
  <span className="mt-auto flex w-fit flex-row items-center gap-1.5 rounded-full border border-warning/50 bg-warning/10 px-2 py-0.5 text-xs text-warning">
    <Gavel className="h-3 w-3" />
    Open change
  </span>
)

/** A rule: its name and kind, its description, the pipes it's on, and a badge while a change to it is open. */
function RuleCard({ rule, link }: { rule: RuleSummary; link: string }) {
  const Icon = rule.kind === 'mechanical' ? Terminal : Bot
  return (
    <Link to={link}>
      <Card className="flex flex-col gap-2 p-4 h-full border border-trim hover:bg-hover-1 cursor-pointer">
        <div className="flex flex-row justify-between items-center gap-2">
          <span className="font-medium truncate" title={rule.name}>
            {rule.name}
          </span>
          <span className="flex flex-row items-center gap-1 text-xs text-text-muted uppercase tracking-wider shrink-0">
            <Icon className="h-3.5 w-3.5" />
            {rule.kind}
          </span>
        </div>
        <p className="text-sm text-text-muted line-clamp-3">{rule.description}</p>
        {rule.pipes.length > 0 && <p className="text-xs text-text-muted">On {rule.pipes.map((p) => (p.project ? `${p.project} › ${p.pipeName}` : p.pipeName)).join(', ')}</p>}
        {rule.problems.length > 0 && <p className="text-xs text-error line-clamp-2">{rule.problems[0]}</p>}
        {rule.change && <OpenChange />}
      </Card>
    </Link>
  )
}
