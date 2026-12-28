import { NotificationChannels } from '../../components/org-settings/notifications/channels-section'
import { PageBody } from '../../components/shell/page-intro'
import { INSTANCE_CHANNELS } from '../data'
import { InstanceHeader } from './instance-header'

/** `/instance/notifications` (`NcInstance`): channels for every organization that sets none of its own. */
export function InstanceNotificationsPage() {
  return (
    <PageBody>
      <InstanceHeader page="notifications" />
      <NotificationChannels
        home={INSTANCE_CHANNELS}
        title="Default channels"
        rulesCaption="Defaults for every organization. Each can set its own."
      />
    </PageBody>
  )
}
