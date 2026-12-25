import { UserPlus } from 'lucide-react'
import { useViewer } from '../../data/dashboard/session'
import { useOrgMembers } from '../../data/dashboard/members'
import { accessEditorPath } from '../../lib/dashboard-paths'
import type { OrgMember } from '../../types/dashboard/org-settings'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { DataTable, type DataColumn } from '../ui/data-table'
import { ShellLink } from '../ui/shell-link'
import { PageBody } from '../shell/page-intro'
import { OrgSettingsIntro } from './org-settings-intro'
import { TopBarContent } from '../navigation/top-bar-slot'
import { ORG_ROLE_LABEL } from '../access/parts/access-draft'
import { PersonCell } from '../access/parts/person-cell'
import { PagedSection } from '../workspaces/paged-section'
import { AccessEditorPanel } from './access-editor-panel'
import { placeLabel } from './access-summary'
import { InvitePeopleDialog } from './invite-people-dialog'
import { PendingInvitations } from './pending-invitations'
import { useOrgScope } from './use-org-scope'

/** "All projects" for owners and admins; one line per place for members. */
function AccessLines({ member }: { member: OrgMember }) {
  if (member.role !== 'member')
    return <span className="text-xs text-foreground/90">All projects</span>
  if (member.places.length === 0) {
    return <span className="text-xs text-muted-foreground">Nothing yet</span>
  }
  return (
    <span className="flex flex-col gap-0.5 text-xs text-foreground/90">
      {member.places.map((place) => (
        <span key={`${place.project.id}:${place.workspace?.id ?? ''}`}>{placeLabel(place)}</span>
      ))}
    </span>
  )
}

export type MembersOverlay =
  { kind: 'access'; userId: string | null; project?: string } | { kind: 'invite' } | null

interface OrgMembersPageProps {
  org: string
  overlay: MembersOverlay
  onOverlayChange: (overlay: MembersOverlay) => void
}

/** `/{org}/settings/members` (`OrgMembers`): everyone, where they can work, and pending invites. */
export function OrgMembersPage({ org, overlay, onOverlayChange }: OrgMembersPageProps) {
  const scope = useOrgScope(org)
  const members = useOrgMembers(org)
  // Pending invites are listed to those who may act on them: an invite's id is its link.
  const canManage = scope?.viewerCan.manageSettings.allowed ?? false
  const viewer = useViewer()

  if (!scope) return null
  const orgInfo = { slug: org, name: scope.org.name }
  const viewerId = viewer.data?.id

  function handleInvite() {
    onOverlayChange({ kind: 'invite' })
  }

  function handleCloseOverlay() {
    onOverlayChange(null)
  }

  // Owners and admins reach everything through their org role; nothing to edit per project.
  function accessAction(member: OrgMember) {
    if (!canManage || member.person.id === viewerId) {
      return <span className="text-xs text-muted-foreground">—</span>
    }
    return (
      <ShellLink
        href={accessEditorPath(org, { userId: member.person.id })}
        className="text-xs font-medium text-status-success "
      >
        Edit access
      </ShellLink>
    )
  }

  const columns: DataColumn<OrgMember>[] = [
    {
      id: 'person',
      header: 'Person',
      cell: (m) => <PersonCell person={m.person} you={m.person.id === viewerId} />,
    },
    {
      id: 'role',
      header: 'Organization role',
      width: '130px',
      cell: (m) => <Badge className="font-normal">{ORG_ROLE_LABEL[m.role]}</Badge>,
    },
    {
      id: 'access',
      header: 'Has access to',
      cell: (m) => <AccessLines member={m} />,
    },
    { id: 'actions', header: 'Actions', width: '120px', cell: accessAction },
  ]

  return (
    <>
      {canManage && (
        <TopBarContent>
          <Button type="button" size="sm" onClick={handleInvite}>
            <UserPlus aria-hidden="true" />
            Invite people
          </Button>
        </TopBarContent>
      )}
      <PageBody>
        <OrgSettingsIntro org={orgInfo} section="members" />
        <PagedSection query={members} what="members" skeleton={{ rows: 5, trailing: 3 }}>
          {(rows, more) => (
            <div className="flex flex-col gap-4">
              <DataTable
                caption={`Members of ${scope.org.name}`}
                columns={columns}
                rows={rows}
                getRowKey={(m) => m.person.id}
                minWidth="820px"
              />
              {more}
            </div>
          )}
        </PagedSection>
        {canManage && <PendingInvitations org={org} />}
      </PageBody>
      {canManage && overlay?.kind === 'access' && (
        <AccessEditorPanel
          // A new person in the URL is a new editor, never the last one's draft.
          key={overlay.userId ?? `add:${overlay.project ?? ''}`}
          org={orgInfo}
          userId={overlay.userId}
          addToProject={overlay.project}
          viewerIsOwner={scope.viewerRole === 'owner'}
          onClose={handleCloseOverlay}
        />
      )}
      {canManage && overlay?.kind === 'invite' && (
        <InvitePeopleDialog org={orgInfo} onClose={handleCloseOverlay} />
      )}
    </>
  )
}
