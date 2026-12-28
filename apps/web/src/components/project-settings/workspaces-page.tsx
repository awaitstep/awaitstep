import { Plus } from 'lucide-react'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { useWorkspaceCards } from '../../data/dashboard/pickers'
import { useScope } from '../../data/dashboard/workspaces'
import { workspacePath, type ProjectSlugs } from '../../lib/dashboard-paths'
import { useFeatureOn } from '../../lib/feature-switches'
import { currentFirst } from '../../lib/current-first'
import { isNew } from '../../lib/time'
import type { WorkspaceCardRow } from '../../data/dashboard/api/pickers'
import { FirstScreen } from '../assistant/first-screen'
import { ActionCard } from '../ui/action-card'
import { Button } from '../ui/button'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { PageBody, PageIntro } from '../shell/page-intro'
import { pickWorkspace, recentWorkspaces } from '../navigation/scope-memory'
import { TopBarContent } from '../navigation/top-bar-slot'
import { EmptyProject } from '../workspaces/empty-project'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { WorkspaceCard } from '../workspaces/parts/workspace-card'
import { NewWorkspaceDialog } from './new-workspace-dialog'
import { ProjectWide } from './parts/project-wide'
import { useProjectScope } from './use-project-scope'

interface WorkspacesPageProps {
  slugs: ProjectSlugs
  /** `?new=workspace` opens the New workspace dialog. */
  dialogOpen: boolean
  onDialogChange: (open: boolean) => void
  /** `?chat=`: the chat a new project's first message began. */
  chatId: string | null
  onChatChange: (chatId: string | null) => void
}

/** A project nothing has been built in yet: its one workspace, with no workflows or functions. */
export function isNewProject(workspaces: Pick<WorkspaceCardRow, 'counts'>[]): boolean {
  if (workspaces.length !== 1) return false
  const { workflows, functions } = workspaces[0]!.counts
  return workflows === 0 && functions === 0
}

/**
 * `/{org}/{project}/workspaces`, the project's own page (`ProjectOverview`): the
 * workspaces and what every one inherits. While the project is new it is the
 * Assistant's first question (`FirstScreen`), or where that is off the welcome
 * (`EmptyProject`) in place of the workspace cards — for
 * those who run it: they see every workspace, so "new" is true for them,
 * while someone given one workspace of a bigger project would see only that.
 */
export function WorkspacesPage({
  slugs,
  dialogOpen,
  onDialogChange,
  chatId,
  onChatChange,
}: WorkspacesPageProps) {
  const scope = useProjectScope(slugs)
  const workspaces = useWorkspaceCards(slugs.org, slugs.project)
  const runsProject = scope?.project.viewerCan.createWorkspace.allowed ?? false
  const only =
    runsProject && workspaces.data && isNewProject(workspaces.data) ? workspaces.data[0]! : null
  // The welcome's buttons work in that workspace, as its viewer may: a place
  // the URL doesn't name, so looked up here (with none, the page's own scope).
  const welcomeScope = useScope({ ...slugs, workspace: only?.slug }).data
  const assistantOn = useFeatureOn('assistant')
  const mayBuild = Boolean(welcomeScope?.found && welcomeScope.workspace?.viewerCan.edit.allowed)
  const assistant = useAssistantStatus(slugs.org, {
    enabled: assistantOn && mayBuild && only !== null,
  })

  if (!scope) return null
  const project = scope.project.project
  const org = { slug: slugs.org, name: scope.org.org.name }
  const canCreate = scope.project.viewerCan.createWorkspace
  const recent = recentWorkspaces(slugs.org, slugs.project)
  const landing = pickWorkspace(
    (workspaces.data ?? []).map((w) => w.slug),
    recent,
  )
  // "You're here" only for a workspace actually opened, never the first-one fallback (D-P3-2).
  const here = landing !== null && recent.includes(landing) ? landing : null

  function handleNew() {
    onDialogChange(true)
  }

  function handleRetryWorkspaces() {
    void workspaces.refetch()
  }

  // One question instead of everything a new project could be set up with.
  const asks = only !== null && assistant.data !== undefined && !assistant.data.off
  // Nothing else is read before it is known whether the project is new.
  const known = !runsProject || !workspaces.isPending
  const deciding = only !== null && (!welcomeScope || assistant.isLoading)

  let workspaceGrid
  if (workspaces.isError) {
    workspaceGrid = (
      <WorkspaceLoadError
        what="the workspaces"
        error={workspaces.error}
        onRetry={handleRetryWorkspaces}
        retrying={workspaces.isFetching}
      />
    )
  } else if (!workspaces.data) {
    workspaceGrid = (
      <LoadingRegion label="Loading workspaces">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Bone key={i} className="h-56 rounded" />
          ))}
        </div>
      </LoadingRegion>
    )
  } else {
    workspaceGrid = (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {currentFirst(workspaces.data, (workspace) => workspace.slug === here).map((workspace) => (
          <WorkspaceCard
            key={workspace.id}
            workspace={workspace}
            href={workspacePath({ ...slugs, workspace: workspace.slug })}
            current={workspace.slug === here}
            isNew={isNew(workspace.createdAt)}
          />
        ))}
        {canCreate.allowed && (
          <ActionCard
            onSelect={handleNew}
            icon={Plus}
            tone="ok"
            title="New workspace"
            description="Give a team its own space."
            variant="dashed"
          />
        )}
      </div>
    )
  }

  return (
    <>
      {canCreate.allowed && (
        <TopBarContent>
          <Button type="button" size="sm" onClick={handleNew}>
            New workspace
          </Button>
        </TopBarContent>
      )}
      <PageBody>
        {asks ? (
          <FirstScreen
            place={{ ...slugs, workspace: only.slug }}
            status={assistant.data}
            chatId={chatId}
            onChat={onChatChange}
          />
        ) : only && welcomeScope?.found && welcomeScope.workspace && !assistant.isLoading ? (
          <EmptyProject
            slugs={{ ...slugs, workspace: only.slug }}
            org={{ name: org.name }}
            project={project}
            workspace={welcomeScope.workspace.workspace}
            readOnly={!welcomeScope.workspace.viewerCan.edit.allowed}
            canAddWorkspace={canCreate.allowed}
          />
        ) : only ? (
          // The welcome waits for its workspace's scope, never flashing the cards first.
          <LoadingRegion label="Loading the project">
            <Bone className="h-64 rounded" />
          </LoadingRegion>
        ) : (
          <>
            <PageIntro
              title="Workspaces"
              description="Workspaces keep each team’s workflows, people and keys separate."
            />
            {workspaceGrid}
          </>
        )}
        {known && !deciding && !asks && <ProjectWide slugs={slugs} orgName={org.name} />}
      </PageBody>
      {dialogOpen && canCreate.allowed && (
        <NewWorkspaceDialog
          open
          onOpenChange={onDialogChange}
          slugs={slugs}
          org={org}
          projectName={project.name}
        />
      )}
    </>
  )
}
