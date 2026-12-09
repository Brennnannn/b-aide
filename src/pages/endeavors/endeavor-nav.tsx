import { ChevronLeft, CircleDot, Folder, PenLine, Plus } from 'lucide-react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Button, navLink, navNode, useHeaderBumpCtx, type NavItemData } from '@ui'
import type { ProjectRef } from '../../../shared/api-types'
import { InnerNav } from '../../components/nav/inner-nav'
import { PipelinePill, pillColor } from '../../components/endeavor/pipeline-strip'
import { projectPath, useRouteProject } from '../../lib/projects'
import { ancestry, endeavorPath } from '../../lib/endeavor-path'
import { NewEndeavorPage } from './new-endeavor'
import { projectActions, sidebarEntries, useProjectEndeavors, type SidebarEntry } from './project-store'
import { WorkPane } from './work-pane'
import type { RootSummary } from '../../../shared/api-types'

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
 * Above All Projects: a folder button (just the icon) and + Endeavor, which takes the rest of the row. Each puts what it makes in the
 * selected folder (highlighted; clicking it again deselects it), or at the top level. A folder starts with its name
 * ready to edit; an endeavor opens as a draft.
 */
function CreateButtons({ project, defaultPublish }: { project: ProjectRef; defaultPublish: string }) {
  const navigate = useNavigate()
  const actions = projectActions(project.dir)
  return (
    <div className="flex flex-row gap-2">
      <Button onClick={actions.addFolder} aria-label="New folder" title="New folder" className="shrink-0 justify-center px-2.5">
        <Folder className="h-4 w-4" />
      </Button>
      <Button
        scheme="primary"
        onClick={() => navigate(endeavorPath(project, actions.addDraft(defaultPublish)))}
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
type LayoutCtx = { project: ProjectRef; roots: RootSummary[]; openRoot?: string; selected: string | null; renaming: string | null; onDraftDeleted: (id: string) => void }

function layoutItems(entries: SidebarEntry[], parent: string | null, ctx: LayoutCtx): NavItemData[] {
  const sidebar = projectActions(ctx.project.dir)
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
          onClick: () => sidebar.select(ctx.selected === entry.id ? null : entry.id),
          rename: {
            editing: ctx.renaming === entry.id,
            onEdit: () => sidebar.startRename(entry.id),
            onRename: (name) => sidebar.rename(entry.id, name),
          },
          remove: {
            confirm: `Delete ${entry.name} folder? All contents will be moved to the parent.`,
            onRemove: () => sidebar.deleteFolder(entry.id),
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
      const root = ctx.roots.find((r) => r.id === entry.id)
      // The root's pill at the right: where its whole tree is, red while something waits on you
      return navLink({
        id: entry.id,
        link: endeavorPath(ctx.project, entry.id),
        label: root?.title ?? entry.id,
        icon: root ? (
          <span title={root.pill?.label ?? 'No pipeline'} className="inline-flex">
            <CircleDot style={{ color: pillColor(root.pill, root.acting) }} />
          </span>
        ) : undefined,
        trailing: root?.pill ? <PipelinePill pill={root.pill} acting={root.acting} names={root.pipeNames} /> : undefined,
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
  if (project === undefined) return null
  if (project === null) return <Navigate to="/endeavors" replace />
  return <ProjectSidebar project={project} />
}

function ProjectSidebar({ project }: { project: ProjectRef }) {
  const navigate = useNavigate()
  const { endeavorId } = useParams()
  const { data, error, selected, renaming } = useProjectEndeavors(project.dir)
  const actions = projectActions(project.dir)
  const openRoot = endeavorId ? ancestry(endeavorId)[0] : undefined

  // Deleting the draft that's open leaves its page for the project's empty one
  const onDraftDeleted = (id: string) => {
    actions.deleteDraft(id)
    if (openRoot === id) navigate(projectPath(project), { replace: true })
  }
  const entries = data ? sidebarEntries(data) : []
  const navItems = layoutItems(entries, null, { project, roots: data?.roots ?? [], openRoot, selected, renaming, onDraftDeleted })

  return (
    <InnerNav
      name={project.name}
      navItems={error && !data ? [] : navItems}
      onMove={actions.move}
      sideActions={[<CreateButtons key="create" project={project} defaultPublish={data?.publishRules[0]?.name ?? ''} />, <AllProjectsButton key="all-projects" />]}
    />
  )
}

/**
 * The work pane for `/endeavors/:project/:endeavorId`: a new root's draft, or an endeavor read
 * from the project. No ID gets the project's empty page.
 */
export function EndeavorPage() {
  const { endeavorId } = useParams()
  const project = useRouteProject()
  if (!project) return null
  return <ProjectEndeavorPage project={project} endeavorId={endeavorId} />
}

function ProjectEndeavorPage({ project, endeavorId }: { project: ProjectRef; endeavorId?: string }) {
  const headerBump = useHeaderBumpCtx(true)
  const { data, error } = useProjectEndeavors(project.dir)
  const draft = data?.drafts.find((entry) => entry.id === endeavorId)
  if (draft) return <NewEndeavorPage key={draft.id} project={project} draft={draft} publishRules={data!.publishRules} />
  if (!endeavorId || (data && endeavorId.startsWith('new-')))
    return (
      <div className={`p-4 text-text-muted ${headerBump}`}>
        {error ?? (endeavorId ? 'That draft is gone.' : 'Open an endeavor from the sidebar, or start one with + Endeavor.')}
      </div>
    )
  return (
    <div className={`relative h-full ${headerBump}`}>
      <WorkPane key={endeavorId} project={project} id={endeavorId} />
    </div>
  )
}
