import { useOrgAdmins } from '../../../data/dashboard/pickers'
import { organizationChannels } from '../../../lib/channel-home'
import { orgPath } from '../../../lib/dashboard-paths'
import { NoAccessPanel } from '../../access/parts/no-access-panel'
import { PageBody } from '../../shell/page-intro'
import { OrgSettingsIntro } from '../org-settings-intro'
import { useOrgScope } from '../use-org-scope'
import { NotificationChannels } from './channels-section'

/** `/{org}/settings/notifications` (`NcOrg`): where the organization's alerts go. */
export function OrgNotificationsPage({ org }: { org: string }) {
  const scope = useOrgScope(org)
  // Owners' and admins' (the API refuses anyone else): nobody else asks for them.
  const canManage = scope?.viewerCan.manageSettings.allowed ?? false
  const admins = useOrgAdmins(org, { enabled: scope !== null && !canManage })

  if (!scope) return null
  const orgInfo = { slug: org, name: scope.org.name }

  return (
    <PageBody>
      <OrgSettingsIntro org={orgInfo} section="notifications" />
      {canManage ? (
        <NotificationChannels
          home={organizationChannels(orgInfo)}
          title="Channels"
          caption="Where your team gets alerts."
          rulesCaption="People in a channel see alerts from every workspace."
        />
      ) : (
        <NoAccessPanel
          title="You can’t see the organization’s notifications"
          why="Owners and admins choose where alerts go."
          orgName={scope.org.name}
          viewerRole={scope.viewerRole}
          givers={admins.data}
          backHref={orgPath(org)}
        />
      )}
    </PageBody>
  )
}
