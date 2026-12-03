import { useNavigate } from 'react-router-dom'
import { useHeaderBumpCtx } from '@ui'
import type { ProjectRef } from '../../../shared/api-types'
import { Endeavor } from '../../components/endeavor/endeavor'
import { ExplorerNav } from '../../components/nav/explorer-nav'
import { PaneLayout } from '../../components/pane-layout/pane-layout'
import { endeavorPath } from '../../lib/endeavor-path'
import { projectPath } from '../../lib/projects'
import { useSampleRules } from '../rules/sample-rules'
import { addSampleRoot } from './sample-endeavor'
import { sampleLayout, type DraftEntry } from './sample-layout'

const fieldClass =
  'w-full min-w-0 rounded-lg border border-trim bg-background px-3 py-2 text-text placeholder-text-muted focus:border-primary focus:outline-none'

/**
 * A new root endeavor before its first message (planning/language.md, Folders): its title and
 * publish kind side by side, then the message box. There's no explanation field: your first
 * message is the explanation, and sending it starts the Dialogue. Send waits for both fields.
 * Sending creates the root: its slug comes from the title, and it takes the draft's place in the
 * sidebar. Until then nothing is on disk, so leaving it just leaves a draft.
 */
export function NewEndeavorPage({ project, draft }: { project: ProjectRef; draft: DraftEntry }) {
  const navigate = useNavigate()
  const headerBump = useHeaderBumpCtx(true)
  const publishRules = useSampleRules().filter((rule) => rule.type === 'publish')
  const title = draft.title.trim()

  const blocked = !title ? 'Give it a title first' : !draft.publish ? 'Pick how it publishes first' : undefined

  const send = (message: string) => {
    const slug = sampleLayout.create(draft.id, message)
    if (!slug) return
    addSampleRoot(slug, title)
    navigate(endeavorPath(project, slug), { replace: true })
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
            onSend={send}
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
                    onChange={(e) => sampleLayout.editDraft(draft.id, { title: e.target.value })}
                    placeholder="Checkout redesign"
                    className={fieldClass}
                  />
                </label>
                <label className="flex flex-1 flex-col gap-1 text-sm">
                  <span className="text-text-muted">Publishes as</span>
                  <select value={draft.publish} onChange={(e) => sampleLayout.editDraft(draft.id, { publish: e.target.value })} className={fieldClass}>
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
            </div>
          </Endeavor>
        }
        right={null}
      />
    </div>
  )
}
