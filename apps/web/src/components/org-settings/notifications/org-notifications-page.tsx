import { useState } from 'react'
import { Bell, Plus } from 'lucide-react'
import type { ChannelRow as Channel } from '@awaitstep/ir'
import { useChannels } from '../../../data/dashboard/notification-channels'
import { useOrgAdmins } from '../../../data/dashboard/pickers'
import { orgPath } from '../../../lib/dashboard-paths'
import { NoAccessPanel } from '../../access/parts/no-access-panel'
import { PageBody } from '../../shell/page-intro'
import { Button } from '../../ui/button'
import { EmptyState } from '../../ui/empty-state'
import { ListCard } from '../../ui/list-card'
import { SectionHeader } from '../../ui/section-header'
import { ListCardSkeleton, LoadingRegion } from '../../ui/skeletons'
import { WorkspaceLoadError } from '../../workspaces/workspace-load-error'
import { OrgSettingsIntro } from '../org-settings-intro'
import { useOrgScope } from '../use-org-scope'
import { AddChannelDialog } from './add-channel-dialog'
import { AlertRules } from './alert-rules'
import { ChannelDialog } from './channel-dialog'
import { ChannelRow } from './channel-row'
import { DeleteChannelDialog } from './delete-channel-dialog'

type Overlay = { kind: 'add' } | { kind: 'edit' | 'delete'; channel: Channel } | null

/** `/{org}/settings/notifications` (`NcOrg`): where the organization's alerts go. */
export function OrgNotificationsPage({ org }: { org: string }) {
  const scope = useOrgScope(org)
  // Owners' and admins' (the API refuses anyone else): nobody else asks for them.
  const canManage = scope?.viewerCan.manageSettings.allowed ?? false
  const channels = useChannels(org, { enabled: canManage })
  const admins = useOrgAdmins(org, { enabled: scope !== null && !canManage })
  const [overlay, setOverlay] = useState<Overlay>(null)

  if (!scope) return null
  const orgInfo = { slug: org, name: scope.org.name }

  function handleAdd() {
    setOverlay({ kind: 'add' })
  }

  function handleClose() {
    setOverlay(null)
  }

  function handleRetry() {
    void channels.refetch()
  }

  const addButton = (
    <Button type="button" size="sm" onClick={handleAdd}>
      <Plus aria-hidden="true" />
      Add channel
    </Button>
  )

  let body
  if (!canManage) {
    body = (
      <NoAccessPanel
        title="You can’t see the organization’s notifications"
        why="Owners and admins choose where alerts go."
        orgName={scope.org.name}
        viewerRole={scope.viewerRole}
        givers={admins.data}
        backHref={orgPath(org)}
      />
    )
  } else if (channels.data?.length === 0) {
    body = (
      <EmptyState
        icon={Bell}
        title="No channels yet"
        description="Send alerts to Slack, Discord, Telegram, email or a webhook."
        action={addButton}
      />
    )
  } else if (channels.data) {
    body = (
      <>
        <section aria-labelledby="channels" className="flex flex-col gap-4">
          <SectionHeader
            id="channels"
            title="Channels"
            caption="Where your team gets alerts."
            action={addButton}
          />
          <ListCard label="Channels">
            {channels.data.map((channel) => (
              <ChannelRow
                key={channel.id}
                org={org}
                channel={channel}
                onEdit={() => setOverlay({ kind: 'edit', channel })}
                onDelete={() => setOverlay({ kind: 'delete', channel })}
              />
            ))}
          </ListCard>
        </section>
        <AlertRules org={orgInfo} />
      </>
    )
  } else if (channels.isError) {
    body = (
      <WorkspaceLoadError
        what="channels"
        error={channels.error}
        onRetry={handleRetry}
        retrying={channels.isFetching}
      />
    )
  } else {
    body = (
      <LoadingRegion label="Loading channels">
        <ListCardSkeleton rows={2} trailing={1} />
      </LoadingRegion>
    )
  }

  return (
    <>
      <PageBody>
        <OrgSettingsIntro org={orgInfo} section="notifications" />
        {body}
      </PageBody>
      {overlay?.kind === 'add' && (
        <AddChannelDialog org={orgInfo} first={channels.data?.length === 0} onClose={handleClose} />
      )}
      {overlay?.kind === 'edit' && (
        <ChannelDialog
          org={org}
          channel={overlay.channel}
          onDelete={() => setOverlay({ kind: 'delete', channel: overlay.channel })}
          onClose={handleClose}
        />
      )}
      {overlay?.kind === 'delete' && (
        <DeleteChannelDialog org={org} channel={overlay.channel} onClose={handleClose} />
      )}
    </>
  )
}
