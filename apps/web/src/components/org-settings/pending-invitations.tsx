import { useState } from 'react'
import { useInvitations } from '../../data/dashboard/members'
import { useCancelInvite, useResendInvite } from '../../data/dashboard/org-settings'
import { timeAgoOrDay } from '../../lib/time'
import { failureText } from '../../lib/action-toast'
import type { Invitation } from '../../types/dashboard/org-settings'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { ListCard, ListRow } from '../ui/list-card'
import { OverviewCard } from '../workspaces/parts/overview-card'
import { PagedSection } from '../workspaces/paged-section'
import { invitationLabel } from './access-summary'

/** Pending invitations, under the Members table; nothing while there are none. */
export function PendingInvitations({ org }: { org: string }) {
  const invitations = useInvitations(org)
  const resend = useResendInvite(org)
  const cancel = useCancelInvite(org)
  const [cancelling, setCancelling] = useState<Invitation | null>(null)

  function handleResend(invitation: Invitation) {
    resend.mutate(invitation.id)
  }

  function handleAskCancel(invitation: Invitation) {
    cancel.reset()
    setCancelling(invitation)
  }

  function handleCancelOpenChange(open: boolean) {
    if (!open) setCancelling(null)
  }

  function handleCancel() {
    if (!cancelling) return
    cancel.mutate(cancelling.id, { onSuccess: () => setCancelling(null) })
  }

  return (
    <>
      <PagedSection query={invitations} what="invitations" quiet>
        {(rows, more) =>
          rows.length === 0 ? null : (
            <OverviewCard title="Pending invitations">
              <ListCard framed={false} label="Pending invitations">
                {rows.map((invitation) => (
                  <ListRow
                    key={invitation.id}
                    title={invitation.email}
                    description={invitationLabel(invitation)}
                    trailing={
                      <>
                        <span className="text-2xs text-muted-foreground">
                          Sent {timeAgoOrDay(invitation.sentAt)}
                        </span>
                        {/* On a phone the buttons end the line, opposite when it was sent. */}
                        <span className="ml-auto flex gap-2 sm:ml-0">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleResend(invitation)}
                          >
                            Resend
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => handleAskCancel(invitation)}
                          >
                            Cancel invite
                          </Button>
                        </span>
                      </>
                    }
                  />
                ))}
              </ListCard>
              {more}
            </OverviewCard>
          )
        }
      </PagedSection>
      {cancelling && (
        <ConfirmDialog
          open
          onOpenChange={handleCancelOpenChange}
          title={`Cancel the invite to ${cancelling.email}?`}
          description={
            failureText(cancel.error, 'Couldn’t cancel the invite.') ??
            'The link in their email stops working. Their access is never granted. You can invite them again later.'
          }
          confirmLabel="Cancel invite"
          cancelLabel="Keep invite"
          onConfirm={handleCancel}
          loading={cancel.isPending}
        />
      )}
    </>
  )
}
