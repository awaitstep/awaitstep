import { ChevronRight, Code, Workflow } from 'lucide-react'
import type { LocalCanvasWorkflow } from '@awaitstep/ir'
import {
  colourAt,
  counted,
  localFolders,
  type LocalOrganization,
  type LocalProject,
} from '../../lib/local-canvas/folders'
import { goTo, useAddressParam } from '../../lib/local-canvas/address'
import { cn } from '../../lib/utils'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { LINKED_ROW, STRETCHED_LINK } from '../ui/linked-row'
import { LIST_ROW_TEXT_CLASS, ListCard, listRowClass } from '../ui/list-card'
import { PillTab, PillTabsList } from '../ui/pill-tabs'
import { Tabs } from '../ui/tabs'
import { Tile } from '../ui/tile'
import {
  WORKSPACE_TILE_CLASS,
  WORKSPACE_TINT_CLASS,
  type WorkspaceColour,
} from '../ui/workspace-colour'
import { ScopeChip } from '../ui/workspace-dot'
import { FUNCTION_BADGE_TITLE } from '../workflows/function-copy'
import { LocalCopyBadge } from './local-copy-badge'
import { LocalLogo } from './local-logo'

interface LocalWorkflowListProps {
  /** The name of the folder the project is kept in. */
  folder: string
  workflows: LocalCanvasWorkflow[]
  onOpen: (path: string) => void
}

/** Where the page stands in the folders; a level not chosen yet is null. */
interface Place {
  organization: string | null
  project: string | null
  workspace: string | null
}

const AT_PARAM = 'at'

function placeAt(at: string | null): Place {
  const [organization = null, project = null, workspace = null] = (at ?? '')
    .split('/')
    .filter(Boolean)
  return { organization, project, workspace }
}

function go(place: Place) {
  goTo({
    [AT_PARAM]: [place.organization, place.project, place.workspace].filter(Boolean).join('/'),
  })
}

const CARD =
  'flex w-full flex-col overflow-hidden rounded border border-border bg-card text-left shadow-sm transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const CARD_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'

/**
 * The workflow folders of the repository, opened the way the dashboard is:
 * an organization, then one of its projects, then a workspace's workflows.
 * A level with one entry is skipped.
 */
export function LocalWorkflowList({ folder, workflows, onOpen }: LocalWorkflowListProps) {
  const place = placeAt(useAddressParam(AT_PARAM))
  const organizations = localFolders(workflows)

  const organization =
    organizations.length === 1
      ? organizations[0]!
      : (organizations.find((one) => one.name === place.organization) ?? null)
  const project =
    organization === null
      ? null
      : organization.projects.length === 1
        ? organization.projects[0]!
        : (organization.projects.find((one) => one.name === place.project) ?? null)

  function handleTop() {
    go({ organization: null, project: null, workspace: null })
  }

  function handleOrganization(name: string) {
    go({ organization: name, project: null, workspace: null })
  }

  function handleProject(name: string) {
    go({ organization: organization?.name ?? null, project: name, workspace: null })
  }

  function handleBackToOrganization() {
    if (organization) handleOrganization(organization.name)
  }

  function handleWorkspace(name: string) {
    go({
      organization: organization?.name ?? null,
      project: project?.name ?? null,
      workspace: name,
    })
  }

  const severalOrganizations = organizations.length > 1
  const severalProjects = (organization?.projects.length ?? 0) > 1

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
        <LocalLogo />
        <nav aria-label="Folders" className="flex min-w-0 flex-1 items-center gap-1 text-sm">
          <Crumb onClick={severalOrganizations && organization ? handleTop : undefined}>
            {folder}
          </Crumb>
          {severalOrganizations && organization && (
            <Crumb onClick={project && severalProjects ? handleBackToOrganization : undefined}>
              {organization.name}
            </Crumb>
          )}
          {!severalOrganizations && severalProjects && project && (
            <Crumb onClick={handleBackToOrganization}>Projects</Crumb>
          )}
          {severalProjects && project && <Crumb>{project.name}</Crumb>}
        </nav>
        <LocalCopyBadge />
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
        {organization === null ? (
          <OrganizationCards organizations={organizations} onOpen={handleOrganization} />
        ) : project === null ? (
          <ProjectCards organization={organization} onOpen={handleProject} />
        ) : (
          <ProjectWorkflows
            project={project}
            workspace={place.workspace}
            onWorkspace={handleWorkspace}
            onOpen={onOpen}
          />
        )}
      </main>
    </div>
  )
}

/** One step of the bar's path: a button when there is somewhere to go back to. */
function Crumb({ children, onClick }: { children: string; onClick?: () => void }) {
  return (
    <>
      <ChevronRight
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground first:hidden"
      />
      {onClick ? (
        <Button
          type="button"
          variant="ghost"
          onClick={onClick}
          className="h-7 min-w-0 px-1.5 text-sm font-medium text-muted-foreground"
        >
          <span className="truncate">{children}</span>
        </Button>
      ) : (
        <span className="min-w-0 truncate px-1.5 font-semibold text-foreground">{children}</span>
      )}
    </>
  )
}

function initialOf(name: string): string {
  return (name[0] ?? '?').toUpperCase()
}

function OrganizationCards({
  organizations,
  onOpen,
}: {
  organizations: LocalOrganization[]
  onOpen: (name: string) => void
}) {
  return (
    <>
      <h1 className="text-xl font-semibold text-foreground">Organizations</h1>
      <ul className={CARD_GRID}>
        {organizations.map((organization) => (
          <li key={organization.name} className="grid">
            <OrganizationCard
              organization={organization}
              colour={colourAt(organizations.indexOf(organization))}
              onOpen={onOpen}
            />
          </li>
        ))}
      </ul>
    </>
  )
}

function OrganizationCard({
  organization,
  colour,
  onOpen,
}: {
  organization: LocalOrganization
  colour: WorkspaceColour
  onOpen: (name: string) => void
}) {
  function handleOpen() {
    onOpen(organization.name)
  }
  return (
    <button type="button" onClick={handleOpen} className={cn(CARD, 'gap-4 p-5')}>
      <span className="flex items-center gap-3.5">
        <Tile size="lg" className={WORKSPACE_TILE_CLASS[colour]}>
          {initialOf(organization.name)}
        </Tile>
        <span className="truncate text-base font-semibold text-foreground">
          {organization.name}
        </span>
      </span>
      <span className="flex flex-wrap gap-1.5">
        <Badge variant="neutral" className="px-2.5 py-1 font-normal">
          {counted(organization.projects.length, 'project')}
        </Badge>
        <Badge variant="neutral" className="px-2.5 py-1 font-normal">
          {counted(organization.workflows, 'workflow')}
        </Badge>
      </span>
    </button>
  )
}

function ProjectCards({
  organization,
  onOpen,
}: {
  organization: LocalOrganization
  onOpen: (name: string) => void
}) {
  return (
    <>
      <h1 className="text-xl font-semibold text-foreground">Projects</h1>
      <ul className={CARD_GRID}>
        {organization.projects.map((project) => (
          <li key={project.name} className="grid">
            <ProjectCard
              project={project}
              colour={colourAt(organization.projects.indexOf(project))}
              onOpen={onOpen}
            />
          </li>
        ))}
      </ul>
    </>
  )
}

function ProjectCard({
  project,
  colour,
  onOpen,
}: {
  project: LocalProject
  colour: WorkspaceColour
  onOpen: (name: string) => void
}) {
  function handleOpen() {
    onOpen(project.name)
  }
  return (
    <button type="button" onClick={handleOpen} className={CARD}>
      <span
        className={cn(
          'flex items-center gap-3.5 border-b px-5 pb-4 pt-5',
          WORKSPACE_TINT_CLASS[colour],
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded bg-muted text-base font-semibold text-foreground"
        >
          {initialOf(project.name)}
        </span>
        <span className="truncate text-base font-semibold text-foreground">{project.name}</span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5 px-5 pb-5 pt-4">
        {project.workspaces.map((workspace) => (
          <ScopeChip key={workspace.name} colour={workspace.colour}>
            {workspace.name}
          </ScopeChip>
        ))}
        <Badge variant="neutral" className="px-2.5 py-1 font-normal">
          {counted(project.workflows, 'workflow')}
        </Badge>
      </span>
    </button>
  )
}

/** A project's workflows, one workspace at a time when it has several. */
function ProjectWorkflows({
  project,
  workspace: chosen,
  onWorkspace,
  onOpen,
}: {
  project: LocalProject
  workspace: string | null
  onWorkspace: (name: string) => void
  onOpen: (path: string) => void
}) {
  const workspace = project.workspaces.find((one) => one.name === chosen) ?? project.workspaces[0]!
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-foreground">Workflows</h1>
        {project.workspaces.length === 1 && workspace.name && (
          <ScopeChip colour={workspace.colour}>{workspace.name}</ScopeChip>
        )}
      </div>
      {project.workspaces.length > 1 && (
        <Tabs value={workspace.name} onValueChange={onWorkspace}>
          <PillTabsList>
            {project.workspaces.map((one) => (
              <PillTab key={one.name} value={one.name} count={one.workflows.length}>
                {one.name}
              </PillTab>
            ))}
          </PillTabsList>
        </Tabs>
      )}
      <ListCard label={workspace.name || 'Workflows'}>
        {workspace.workflows.map((workflow) => (
          <WorkflowRow key={workflow.path} workflow={workflow} onOpen={onOpen} />
        ))}
      </ListCard>
    </>
  )
}

/** One workflow, as a row of the dashboard's Workflows list: the whole row opens it. */
function WorkflowRow({
  workflow,
  onOpen,
}: {
  workflow: LocalCanvasWorkflow
  onOpen: (path: string) => void
}) {
  function handleOpen() {
    onOpen(workflow.path)
  }
  const isFunction = workflow.kind === 'script'
  return (
    <li className={cn(listRowClass(true), LINKED_ROW)}>
      <Tile>{isFunction ? <Code /> : <Workflow />}</Tile>
      <div className={LIST_ROW_TEXT_CLASS}>
        <button
          type="button"
          onClick={handleOpen}
          className={cn('w-fit text-left text-sm font-semibold text-foreground', STRETCHED_LINK)}
        >
          {workflow.name || workflow.path}
        </button>
        <span className="font-mono text-2xs text-muted-foreground">{workflow.path}</span>
      </div>
      <Badge variant="outline" title={isFunction ? FUNCTION_BADGE_TITLE : undefined}>
        {isFunction ? 'Function' : 'Workflow'}
      </Badge>
    </li>
  )
}
