import { ChevronLeft, Folder, PenLine, Plus } from 'lucide-react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Button, navLink, navNode, useHeaderBumpCtx, type NavItemData } from '@ui'
import type { ProjectRef } from '../../../shared/api-types'
import { InnerNav } from '../../components/nav/inner-nav'
import { activityStyle } from '../../components/status-pill'
import { projectPath, useRouteProject } from '../../lib/projects'
import { ancestry, endeavorPath } from '../../lib/endeavor-path'
import { useSampleRules } from '../rules/sample-rules'
import { isSampleId, SampleWorkPane, sampleRoot } from './sample-endeavor'
import { sampleLayout, useSampleLayout, type SidebarEntry } from './sample-layout'
import { NewEndeavorPage } from './new-endeavor'

/** Docked at the bottom of the endeavor sidebar: back to the project list. */
function AllProjectsButton() {
  const navigate = useNavigate()
  return (
    <Button onClick={() => navigate('/endeavors')} className="w-full justify-center gap-2">
      <ChevronLeft className="h-4 w-4" />
      All Projects
    </Button>
  )
}

/**
 * Above All Projects: + Folder and + Endeavor, side by side. Each puts what it makes in the
 * selected folder (highlighted; clicking it again deselects it), or at the top level. A folder starts with its name
 * ready to edit; an endeavor opens as a draft.
 */
function CreateButtons({ project }: { project: ProjectRef }) {
  const navigate = useNavigate()
  const publishRules = useSampleRules().filter((rule) => rule.type === 'publish')
  return (
    <div className="flex flex-row gap-2">
      <Button onClick={sampleLayout.addFolder} className="flex-1 justify-center gap-1.5 px-2">
        <Plus className="h-4 w-4" />
        Folder
      </Button>
      <Button
        scheme="primary"
        onClick={() => navigate(endeavorPath(project, sampleLayout.addDraft(publishRules[0]?.name ?? '')))}
        className="flex-1 justify-center gap-1.5 px-2"
      >
        <Plus className="h-4 w-4" />
        Endeavor
      </Button>
    </div>
  )
}

/**
 * Builds the sidebar tree from the layout's flat list: folders as nodes (in their order), roots
 * and drafts as links, each root with its pill's icon in its pill's colour.
 */
type LayoutCtx = { project: ProjectRef; openRoot?: string; selected: string | null; renaming: string | null; onDraftDeleted: (id: string) => void }

function layoutItems(entries: SidebarEntry[], parent: string | null, ctx: LayoutCtx): NavItemData[] {
  return entries
    .filter((entry) => entry.parent === parent)
    .map((entry) => {
      if (entry.kind === 'folder')
        return navNode({
          id: entry.id,
          label: entry.name,
          icon: <Folder />,
          active: ctx.selected === entry.id,
          defaultOpen: true,
          onClick: () => sampleLayout.select(ctx.selected === entry.id ? null : entry.id),
          rename: {
            editing: ctx.renaming === entry.id,
            onEdit: () => sampleLayout.startRename(entry.id),
            onRename: (name) => sampleLayout.rename(entry.id, name),
          },
          remove: {
            confirm: `Delete ${entry.name} folder? All contents will be moved to the parent.`,
            onRemove: () => sampleLayout.deleteFolder(entry.id),
          },
          children: layoutItems(entries, entry.id, ctx),
        })
      const active = ctx.openRoot === entry.id
      if (entry.kind === 'draft')
        return navLink({
          id: entry.id,
          link: endeavorPath(ctx.project, entry.id),
          label: entry.title || 'Untitled',
          icon: <PenLine />,
          active,
          remove: {
            confirm: `Delete the ${entry.title || 'Untitled'} draft? It was never created, so nothing else changes.`,
            onRemove: () => ctx.onDraftDeleted(entry.id),
          },
        })
      const root = sampleRoot(entry.id)
      const style = root ? activityStyle(root.activity) : undefined
      const Icon = style?.icon
      return navLink({
        id: entry.id,
        link: endeavorPath(ctx.project, entry.id),
        label: root?.title ?? entry.id,
        icon: Icon ? <Icon style={{ color: style.color }} /> : undefined,
        active,
      })
    })
}

/**
 * Endeavors inside one project (`/endeavors/:project`): a sidebar of your folders and root
 * endeavors, arranged by dragging (a move only rewrites the layout, never an endeavor's files),
 * with + Folder / + Endeavor and a way back to the project list at the bottom. An unknown project
 * name sends you back to the list.
 */
export function EndeavorNav() {
  const project = useRouteProject()
  const navigate = useNavigate()
  const { endeavorId } = useParams()
  const { entries, selected, renaming } = useSampleLayout()
  const openRoot = endeavorId ? ancestry(endeavorId)[0] : undefined

  if (project === undefined) return null
  if (project === null) return <Navigate to="/endeavors" replace />

  // Deleting the draft that's open leaves its page for the project's empty one
  const onDraftDeleted = (id: string) => {
    sampleLayout.deleteDraft(id)
    if (openRoot === id) navigate(projectPath(project), { replace: true })
  }
  const navItems = layoutItems(entries, null, { project, openRoot, selected, renaming, onDraftDeleted })

  return (
    <InnerNav
      name={project.name}
      navItems={navItems}
      onMove={sampleLayout.move}
      sideActions={[<CreateButtons key="create" project={project} />, <AllProjectsButton key="all-projects" />]}
    />
  )
}

/**
 * The work pane for `/endeavors/:project/:endeavorId`: a new root's draft, or an endeavor.
 * TEMPORARY: endeavors aren't read from the project yet, so it shows the sample tree; an unknown
 * ID (or none) gets the empty page.
 */
export function EndeavorPage() {
  const { endeavorId } = useParams()
  const project = useRouteProject()
  const headerBump = useHeaderBumpCtx(true)
  const { entries, firstMessages } = useSampleLayout()

  if (!project) return null
  const draft = entries.find((entry) => entry.id === endeavorId && entry.kind === 'draft')
  if (draft?.kind === 'draft') return <NewEndeavorPage key={draft.id} project={project} draft={draft} />
  if (!isSampleId(endeavorId))
    return (
      <div className={`p-4 text-text-muted ${headerBump}`}>
        {endeavorId ? 'No endeavor with that ID.' : 'Open an endeavor from the sidebar, or start one with + Endeavor.'}
      </div>
    )

  return (
    <div className={`relative h-full ${headerBump}`}>
      <SampleWorkPane key={endeavorId} project={project} id={endeavorId} firstMessage={firstMessages[endeavorId]} />
    </div>
  )
}
