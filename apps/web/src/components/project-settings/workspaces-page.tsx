import { Braces, Plus, Share2, Users } from 'lucide-react'
import { useProjectSummary } from '../../data/dashboard/projects'
import { useWorkspaceCards } from '../../data/dashboard/pickers'
import { useScope } from '../../data/dashboard/workspaces'
import { projectPagePath, workspacePath, type ProjectSlugs } from '../../lib/dashboard-paths'
import { plural, pluralNoun } from '../../lib/plural'
import { currentFirst } from '../../lib/current-first'
import { isNew } from '../../lib/time'
import type { WorkspaceCardRow } from '../../data/dashboard/api/pickers'
import { ActionCard } from '../ui/action-card'
import { AvatarStack } from '../ui/avatar-stack'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { SectionHeader } from '../ui/section-header'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { ScopeChip } from '../ui/workspace-dot'
import { PageBody, PageIntro } from '../shell/page-intro'
import { pickWorkspace, recentWorkspaces } from '../navigation/scope-memory'
import { TopBarContent } from '../navigation/top-bar-slot'
import { EmptyProject } from '../workspaces/empty-project'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { WorkspaceCard } from '../workspaces/parts/workspace-card'
import { NewWorkspaceDialog } from './new-workspace-dialog'
import { ProjectPoolCard } from './parts/project-pool-card'
import { useProjectScope } from './use-project-scope'

interface WorkspacesPageProps {
  slugs: ProjectSlugs
  /** `?new=workspace` opens the New workspace dialog. */
  dialogOpen: boolean
  onDialogChange: (open: boolean) => void
}

function PoolSkeleton() {
  return (
    <LoadingRegion label="Loading the project-wide items">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Bone key={i} className="h-40 rounded" />
        ))}
      </div>
    </LoadingRegion>
  )
}

/** "5 variables, 2 set here, 3 from Acme": the parts that are not zero. */
function variablesCaption(
  variables: { total: number; own: number; inherited: number },
  orgName: string,
): string {
  const parts = [pluralNoun(variables.total, 'variable')]
  if (variables.own > 0 && variables.inherited > 0) parts.push(`${variables.own} set here`)
  if (variables.inherited > 0) parts.push(`${variables.inherited} from ${orgName}`)
  return parts.join(', ')
}

function MoreChip({ count }: { count: number }) {
  if (count <= 0) return null
  return <Badge className="font-normal text-muted-foreground">+{count}</Badge>
}

/** A project nothing has been built in yet: its one workspace, with no workflows or functions. */
export function isNewProject(workspaces: Pick<WorkspaceCardRow, 'counts'>[]): boolean {
  if (workspaces.length !== 1) return false
  const { workflows, functions } = workspaces[0]!.counts
  return workflows === 0 && functions === 0
}

/**
 * `/{org}/{project}/workspaces`, the project's own page (`ProjectOverview`): the
 * workspaces and what every one inherits. While the project is new it opens
 * with the welcome (`EmptyProject`) in place of the workspace cards — for
 * those who run it: they see every workspace, so "new" is true for them,
 * while someone given one workspace of a bigger project would see only that.
 */
export function WorkspacesPage({ slugs, dialogOpen, onDialogChange }: WorkspacesPageProps) {
  const scope = useProjectScope(slugs)
  const workspaces = useWorkspaceCards(slugs.org, slugs.project)
  const runsProject = scope?.project.viewerCan.createWorkspace.allowed ?? false
  const only =
    runsProject && workspaces.data && isNewProject(workspaces.data) ? workspaces.data[0]! : null
  // The welcome's buttons work in that workspace, as its viewer may: a place
  // the URL doesn't name, so looked up here (with none, the page's own scope).
  const welcomeScope = useScope({ ...slugs, workspace: only?.slug }).data
  const summary = useProjectSummary(slugs.org, slugs.project)

  if (!scope) return null
  const project = scope.project.project
  const org = { slug: slugs.org, name: scope.org.org.name }
  const canCreate = scope.project.viewerCan.createWorkspace
  const pool = [summary]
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

  function handleRetry() {
    for (const query of pool) {
      if (query.isError) void query.refetch()
    }
  }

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

  const failed = pool.find((query) => query.isError)
  let poolBody
  if (failed) {
    poolBody = (
      <WorkspaceLoadError
        what="the project-wide items"
        error={failed.error}
        onRetry={handleRetry}
        retrying={pool.some((query) => query.isFetching)}
      />
    )
  } else if (!summary.data) {
    poolBody = <PoolSkeleton />
  } else {
    const { admins, variables, shared, projectKeys } = summary.data
    // The count is the big number; the caption carries only its noun.
    const sharedCaption = `${pluralNoun(shared.count, 'item')} shared with every workspace`
    poolBody = (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <ProjectPoolCard
          href={projectPagePath(slugs, 'members')}
          icon={Users}
          tone="info"
          title="Members & keys"
          count={admins.count}
          caption={`${pluralNoun(admins.count, 'admin')} can open every workspace`}
        >
          <span className="flex items-center gap-2.5">
            <AvatarStack people={admins.people} />
            <Badge className="font-normal">{plural(projectKeys, 'project key')}</Badge>
          </span>
        </ProjectPoolCard>
        <ProjectPoolCard
          href={projectPagePath(slugs, 'variables')}
          icon={Braces}
          tone="warn"
          title="Variables"
          count={variables.total}
          caption={variablesCaption(variables, org.name)}
        >
          <span className="flex flex-wrap gap-1.5">
            {variables.first.map((name) => (
              <Badge key={name} className="rounded-md font-mono font-normal">
                {name}
              </Badge>
            ))}
            <MoreChip count={variables.total - variables.first.length} />
          </span>
        </ProjectPoolCard>
        <ProjectPoolCard
          href={projectPagePath(slugs, 'shared')}
          icon={Share2}
          tone="ok"
          title="Workflows & functions"
          count={shared.count}
          caption={sharedCaption}
        >
          <span className="flex flex-wrap gap-1.5">
            {shared.first.map((item) => (
              <ScopeChip
                key={item.id}
                colour={item.from.colour}
                title={`${item.name} · ${item.from.name}`}
              >
                {item.name} · {item.from.name}
              </ScopeChip>
            ))}
            <MoreChip count={shared.count - shared.first.length} />
          </span>
        </ProjectPoolCard>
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
        {only && welcomeScope?.found && welcomeScope.workspace ? (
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
        <section className="flex flex-col gap-3.5">
          <SectionHeader title="Project-wide" caption="Every workspace inherits these." />
          {poolBody}
        </section>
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
