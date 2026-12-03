import { useNavigate } from 'react-router-dom'
import { useHeaderBumpCtx } from '@ui'
import { useState } from 'react'
import type { DraftEntry, ProjectRef, PublishRuleRef } from '../../../shared/api-types'
import { Endeavor } from '../../components/endeavor/endeavor'
import { ExplorerNav } from '../../components/nav/explorer-nav'
import { PaneLayout } from '../../components/pane-layout/pane-layout'
import { endeavorPath } from '../../lib/endeavor-path'
import { projectPath } from '../../lib/projects'
import { projectActions } from './project-store'

const fieldClass =
  'w-full min-w-0 rounded-lg border border-trim bg-background px-3 py-2 text-text placeholder-text-muted focus:border-primary focus:outline-none'

/**
 * A new root endeavor before its first message (planning/language.md, Folders): its title and
 * publish kind side by side, then the message box. There's no explanation field: your first
 * message is the explanation, and sending it starts the Dialogue. Send waits for both fields.
 * Sending creates the root: its slug comes from the title, and it takes the draft's place in the
 * sidebar. Until then nothing is on disk, so leaving it just leaves a draft.
 */
export function NewEndeavorPage({ project, draft, publishRules }: { project: ProjectRef; draft: DraftEntry; publishRules: PublishRuleRef[] }) {
  const navigate = useNavigate()
  const headerBump = useHeaderBumpCtx(true)
  const sidebar = projectActions(project.dir)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const title = draft.title.trim()

  const blocked = creating ? 'Creating it…' : !title ? 'Give it a title first' : !draft.publish ? 'Pick how it publishes first' : undefined

  const send = async (message: string) => {
    setCreating(true)
    setError(null)
    try {
      const root = await sidebar.create(draft.id, message)
      navigate(endeavorPath(project, root), { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setCreating(false)
    }
  }

  return (
    <div className={`relative h-full ${headerBump}`}>
      <ExplorerNav
        levels={[
          { name: project.name, link: projectPath(project) },
          { name: title || 'Untitled', link: endeavorPath(project, draft.id) },
        ]}
      />
      <PaneLayout
        mode="main-side"
        left={
          <Endeavor
            mode="full"
            heroId={draft.id}
            title={title || 'New endeavor'}
            activity={{ stage: null, state: 'open', acting: false }}
            onSend={(text) => void send(text)}
            sendBlocked={blocked}
            placeholder="Describe what you want. Sending starts the Dialogue."
          >
            <div className="flex flex-col gap-3">
              <div className="flex flex-row gap-3">
                <label className="flex flex-1 flex-col gap-1 text-sm">
                  <span className="text-text-muted">Title</span>
                  <input
                    autoFocus
                    value={draft.title}
                    onChange={(e) => sidebar.editDraft(draft.id, { title: e.target.value })}
                    placeholder="Checkout redesign"
                    className={fieldClass}
                  />
                </label>
                <label className="flex flex-1 flex-col gap-1 text-sm">
                  <span className="text-text-muted">Publishes as</span>
                  <select value={draft.publish} onChange={(e) => sidebar.editDraft(draft.id, { publish: e.target.value })} className={fieldClass}>
                    {!draft.publish && (
                      <option value="" disabled>
                        Pick a publish rule
                      </option>
                    )}
                    {publishRules.map((rule) => (
                      <option key={rule.name} value={rule.name}>
                        {rule.name[0]!.toUpperCase() + rule.name.slice(1)} · {rule.description}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {!publishRules.length && <p className="text-sm text-text-muted">No publish rules on the complete branch. Set up the project in Settings &gt; Projects first.</p>}
              {error && <p className="text-sm text-error">{error}</p>}
            </div>
          </Endeavor>
        }
        right={null}
      />
    </div>
  )
}
