import { Plus } from 'lucide-react'
import { useProjectWide, useProjectWorkspaceOnly } from '../../data/dashboard/members'
import { useViewer } from '../../data/dashboard/session'
import {
  accessEditorPath,
  projectMembersAddPath,
  type ProjectSlugs,
} from '../../lib/dashboard-paths'
import { AddProjectPeopleDialog } from './add-project-people-dialog'
import type { ProjectWideRole } from '@awaitstep/ir'
import type { ProjectPerson, WorkspacesPerson } from '../../types/dashboard/access'
import type { WorkspaceRole } from '../../types/dashboard/workspaces'
import { Badge } from '../ui/badge'
import { buttonVariants } from '../ui/button'
import { DataTable, type DataColumn } from '../ui/data-table'
import { ShellLink } from '../ui/shell-link'
import { ScopeChip } from '../ui/workspace-dot'
import { PageBody, PageIntro } from '../shell/page-intro'
import { TopBarContent } from '../navigation/top-bar-slot'
import { PersonCell } from '../access/parts/person-cell'
import { OverviewCard } from '../workspaces/parts/overview-card'
import { PagedSection } from '../workspaces/paged-section'
import { useProjectScope } from './use-project-scope'

const WIDE_ROLE_LABEL: Record<ProjectWideRole, string> = {
  owner: 'Owner · whole organization',
  'org-admin': 'Admin · whole organization',
  'project-admin': 'Project admin',
  'project-member': 'Project member',
}

const WORKSPACE_ROLE_LABEL: Record<WorkspaceRole, string> = {
  admin: 'Workspace admin',
  editor: 'Editor',
  viewer: 'Viewer',
}

interface MembersPageProps {
  slugs: ProjectSlugs
  /** Add people is open (`?access=add`): `AddToProject`, for the project's admins. */
  adding?: boolean
  onCloseAdd?: () => void
}

/** `/{org}/{project}/members` (`ProjectMembers`): who opens every workspace, and who opens some. */
export function MembersPage({ slugs, adding = false, onCloseAdd }: MembersPageProps) {
  const scope = useProjectScope(slugs)
  const whole = useProjectWide(slugs.org, slugs.project)
  const only = useProjectWorkspaceOnly(slugs.org, slugs.project)
  const viewer = useViewer()

  if (!scope) return null
  const project = scope.project.project
  // Edit access opens the org's access editor, which org owners and admins run; Add people is
  // the project's own (`AddToProject`), so its admins add and invite into it too.
  const canManage = scope.org.viewerCan.manageSettings.allowed
  const canAdd = scope.project.viewerCan.manageMembers.allowed
  const viewerId = viewer.data?.id

  function handleCloseAdd() {
    onCloseAdd?.()
  }

  // Org owners and admins get their access from the org, so it is edited there, not per project.
  function editLink(userId: string, fromOrg: boolean) {
    if (!canManage || fromOrg || userId === viewerId) {
      return <span className="text-xs text-muted-foreground">—</span>
    }
    return (
      <ShellLink
        href={accessEditorPath(slugs.org, { userId })}
        className="text-xs font-medium text-status-success "
      >
        Edit access
      </ShellLink>
    )
  }

  const wholeColumns: DataColumn<ProjectPerson>[] = [
    {
      id: 'person',
      header: 'Person',
      cell: (row) => <PersonCell person={row.person} you={row.person.id === viewerId} />,
    },
    {
      id: 'role',
      header: 'Role',
      width: '180px',
      cell: (row) => <Badge className="font-normal">{WIDE_ROLE_LABEL[row.role]}</Badge>,
    },
    {
      id: 'workspaces',
      header: 'Workspaces',
      cell: () => <span className="text-xs text-muted-foreground">Every workspace</span>,
    },
    {
      id: 'action',
      header: '',
      width: '110px',
      cell: (row) => editLink(row.person.id, row.role === 'owner' || row.role === 'org-admin'),
    },
  ]

  const onlyColumns: DataColumn<WorkspacesPerson>[] = [
    {
      id: 'person',
      header: 'Person',
      cell: (row) => <PersonCell person={row.person} you={row.person.id === viewerId} />,
    },
    {
      id: 'role',
      header: 'Project role',
      width: '180px',
      cell: () => <Badge className="font-normal">Member</Badge>,
    },
    {
      id: 'workspaces',
      header: 'Workspace and role',
      cell: (row) => (
        <span className="flex flex-wrap gap-x-3 gap-y-1.5">
          {row.workspaces.map(({ role, ...workspace }) => (
            <span key={workspace.id} className="flex items-center gap-1.5">
              <ScopeChip colour={workspace.colour}>{workspace.name}</ScopeChip>
              <span className="text-xs text-muted-foreground">{WORKSPACE_ROLE_LABEL[role]}</span>
            </span>
          ))}
        </span>
      ),
    },
    { id: 'action', header: '', width: '110px', cell: (row) => editLink(row.person.id, false) },
  ]

  return (
    <>
      {canAdd && (
        <TopBarContent>
          <ShellLink href={projectMembersAddPath(slugs)} className={buttonVariants({ size: 'sm' })}>
            <Plus aria-hidden="true" />
            Add people
          </ShellLink>
        </TopBarContent>
      )}
      <PageBody>
        <PageIntro
          title="Members"
          description="People in this project and the workspaces they can open."
        />
        <PagedSection query={whole} what="members">
          {(rows, more) => (
            <OverviewCard title="Projects">
              <DataTable
                caption={`People who can open every workspace in ${project.name}`}
                columns={wholeColumns}
                rows={rows}
                getRowKey={(row) => row.person.id}
                minWidth="820px"
                framed={false}
              />
              {more}
            </OverviewCard>
          )}
        </PagedSection>
        <PagedSection query={only} what="members" skeleton={{ rows: 3, trailing: 2 }}>
          {(rows, more) => (
            <OverviewCard title="Workspaces">
              <DataTable
                caption={`People who can open some workspaces in ${project.name}`}
                columns={onlyColumns}
                rows={rows}
                getRowKey={(row) => row.person.id}
                empty="Nobody is limited to single workspaces."
                minWidth="820px"
                framed={false}
              />
              {more}
            </OverviewCard>
          )}
        </PagedSection>
      </PageBody>
      {canAdd && adding && (
        <AddProjectPeopleDialog
          slugs={slugs}
          orgName={scope.org.org.name}
          projectName={project.name}
          canInvite={canAdd}
          onClose={handleCloseAdd}
        />
      )}
    </>
  )
}
