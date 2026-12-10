import { Folder, Plus, User } from 'lucide-react'
import { useMatch, useNavigate } from 'react-router-dom'
import { Button, navLink } from '@ui'
import { InnerNav } from '../../components/nav/inner-nav'
import { useStatus } from '../../lib/status-context'

/**
 * Where rules are listed (decided 2026-12-10): one entry per project, `/rules/project/<name>`, and
 * **User** for your own rules in `~/.b-aide/rules/`, `/rules/user`. Both pages work the same way.
 */
export type RulesWhere = { scope: string; label: string; base: string }

/** The scope the URL names: a known project by folder name, or your own rules. `undefined` while loading, `null` if unknown. */
export function useRulesWhere(): RulesWhere | null | undefined {
  const { status } = useStatus()
  const project = useMatch('/rules/project/:project/*')?.params.project
  const user = useMatch('/rules/user/*')
  if (user) return { scope: 'user', label: 'Your rules', base: '/rules/user' }
  if (!status) return undefined
  const known = status.projects.find((p) => p.name === project)
  return known ? { scope: known.dir, label: known.name, base: `/rules/project/${encodeURIComponent(known.name)}` } : null
}

/** The Rules section (`/rules`): a project per entry, then User, and Create New for where you are. */
export function RulesNav() {
  const { status } = useStatus()
  const where = useRulesWhere()
  const navigate = useNavigate()
  const navItems = [
    ...(status?.projects ?? []).map((p) => navLink({ link: `/rules/project/${encodeURIComponent(p.name)}`, label: p.name, icon: <Folder /> })),
    navLink({ link: '/rules/user', label: 'User', icon: <User /> }),
  ]
  return (
    <InnerNav
      name="Rules"
      navItems={navItems}
      sideActions={
        where
          ? [
              <Button key="create" scheme="primary" onClick={() => navigate(`${where.base}/new`)} className="w-full justify-center gap-2">
                <Plus className="h-4 w-4" />
                Create New
              </Button>,
            ]
          : []
      }
    />
  )
}
