import { useState, type SubmitEvent } from 'react'
import type { InstanceOwner, InstanceOwnerInvite } from '@awaitstep/ir/self-host'
import {
  useAddInstanceOwner,
  useInstanceOwners,
  useRemoveInstanceOwner,
  useRemoveOwnerInvite,
} from '../data'
import { formatDate } from '../../lib/time'
import { failureText } from '../../lib/action-toast'
import { PageBody } from '../../components/shell/page-intro'
import { Avatar } from '../../components/ui/avatar'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { ConfirmDialog } from '../../components/ui/confirm-dialog'
import { FormField } from '../../components/ui/form-field'
import { Input } from '../../components/ui/input'
import { ListCard, ListRow } from '../../components/ui/list-card'
import { SectionHeader } from '../../components/ui/section-header'
import { LoadedQuery } from '../../components/workspaces/loaded-query'
import { InstanceHeader } from './instance-header'

/** `/instance/owners` (board 42a, Owners): who runs this install. */
export function InstanceOwnersPage() {
  const owners = useInstanceOwners()
  return (
    <PageBody>
      <InstanceHeader page="owners" owners={owners.data?.owners.length} />
      <section className="settings-width flex flex-col gap-3">
        <SectionHeader
          title="Instance owners"
          direction="column"
          caption="Can change every instance setting. The last owner can’t be removed."
        />
        <LoadedQuery query={owners} what="instance owners">
          {(data) => <OwnersList owners={data.owners} invites={data.invites} />}
        </LoadedQuery>
      </section>
      <AddOwnerForm />
    </PageBody>
  )
}

interface OwnersListProps {
  owners: InstanceOwner[]
  invites: InstanceOwnerInvite[]
}

function OwnersList({ owners, invites }: OwnersListProps) {
  const remove = useRemoveInstanceOwner()
  const [removing, setRemoving] = useState<InstanceOwner | null>(null)
  const only = owners.length === 1

  function handleOpenChange(open: boolean) {
    if (!open) setRemoving(null)
  }

  function handleRemove() {
    if (!removing) return
    const self = removing.you
    remove.mutate(removing.id, {
      onSuccess: () => {
        setRemoving(null)
        // No longer an owner: this page is gone, and the session must say so.
        if (self) window.location.assign('/dashboard')
      },
    })
  }

  function startRemoving(owner: InstanceOwner) {
    remove.reset()
    setRemoving(owner)
  }

  return (
    <>
      <ListCard label="Instance owners">
        {owners.map((owner) => (
          <OwnerRow key={owner.id} owner={owner} only={only} onRemove={startRemoving} />
        ))}
        {invites.map((invite) => (
          <InviteRow key={invite.email} invite={invite} />
        ))}
      </ListCard>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={handleOpenChange}
        title={removing?.you ? 'Stop being an instance owner?' : `Remove ${removing?.name ?? ''}?`}
        description={
          failureText(remove.error, 'Couldn’t remove the owner.') ??
          (removing?.you
            ? 'You’ll lose this page. Another owner can add you back.'
            : 'They keep their account and lose instance settings.')
        }
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={handleRemove}
        loading={remove.isPending}
      />
    </>
  )
}

interface OwnerRowProps {
  owner: InstanceOwner
  /** The only owner: can't be removed. */
  only: boolean
  onRemove: (owner: InstanceOwner) => void
}

function OwnerRow({ owner, only, onRemove }: OwnerRowProps) {
  function handleRemove() {
    onRemove(owner)
  }

  return (
    <ListRow
      leading={<Avatar name={owner.name} email={owner.email} src={owner.image} />}
      title={owner.name || owner.email}
      badge={owner.you && <Badge variant="neutral">You</Badge>}
      description={owner.email}
      trailing={
        !only && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Remove ${owner.name || owner.email}`}
            onClick={handleRemove}
          >
            Remove
          </Button>
        )
      }
    />
  )
}

function InviteRow({ invite }: { invite: InstanceOwnerInvite }) {
  const withdraw = useRemoveOwnerInvite()

  function handleWithdraw() {
    withdraw.mutate(invite.email)
  }

  return (
    <ListRow
      leading={<Avatar email={invite.email} />}
      title={invite.email}
      badge={<Badge variant="neutral">Invited</Badge>}
      description={`Becomes an owner on first sign-in. Open until ${formatDate(invite.expiresAt)}.`}
      trailing={
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Withdraw the invite for ${invite.email}`}
          loading={withdraw.isPending}
          onClick={handleWithdraw}
        >
          Withdraw
        </Button>
      }
    />
  )
}

function AddOwnerForm() {
  const add = useAddInstanceOwner()
  const [email, setEmail] = useState('')

  function handleEmail(value: string) {
    add.reset()
    setEmail(value)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    add.mutate(email.trim(), { onSuccess: () => setEmail('') })
  }

  return (
    <section className="settings-width flex flex-col gap-3">
      <SectionHeader
        title="Add an owner"
        direction="column"
        caption="By email. Without an account yet, they become an owner when they first sign in."
      />
      <form onSubmit={handleSubmit} className="flex flex-wrap items-start gap-2.5">
        <div className="min-w-60 flex-1">
          <FormField label="Email">
            <Input
              type="email"
              value={email}
              onChange={(e) => handleEmail(e.target.value)}
              placeholder="name@example.com"
            />
          </FormField>
        </div>
        <Button
          type="submit"
          className="mt-7"
          loading={add.isPending}
          disabled={email.trim() === ''}
        >
          Add owner
        </Button>
      </form>
    </section>
  )
}
