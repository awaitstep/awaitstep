import { useState } from 'react'
import { format } from 'date-fns'
import { KeyRound, Smartphone } from 'lucide-react'
import type { AccountPasskey, SecondStep } from '@awaitstep/ir'
import { useAddPasskey, useRemovePasskey, useSecondStep } from '../../data/dashboard/second-step'
import { RenamePasskeyDialog } from '../second-step/rename-passkey-dialog'
import { AuthenticatorActions } from './authenticator-actions'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { ListCard, ListRow } from '../ui/list-card'
import { SectionHeader } from '../ui/section-header'
import { Tile } from '../ui/tile'
import { LoadedQuery } from '../workspaces/loaded-query'

function RemovePasskey({ passkey }: { passkey: AccountPasskey }) {
  const remove = useRemovePasskey()
  const [asking, setAsking] = useState(false)

  function handleAsk() {
    setAsking(true)
  }

  function handleConfirm() {
    remove.mutate(passkey.id, { onSettled: () => setAsking(false) })
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={`Remove ${passkey.name ?? 'passkey'}`}
        onClick={handleAsk}
      >
        Remove
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Remove this passkey?"
        description="You won’t be able to sign in or confirm with it."
        confirmLabel="Remove"
        onConfirm={handleConfirm}
        loading={remove.isPending}
      />
    </>
  )
}

function passkeyAdded(passkey: AccountPasskey): string {
  return passkey.createdAt
    ? `Added ${format(new Date(passkey.createdAt), 'd MMM yyyy')}`
    : 'Passkey'
}

function SecondStepList({ data }: { data: SecondStep }) {
  const addPasskey = useAddPasskey()

  function handleAddPasskey() {
    addPasskey.mutate()
  }

  return (
    <>
      <ListCard label="Passkeys and authenticator app">
        <ListRow
          leading={
            <Tile>
              <Smartphone />
            </Tile>
          }
          title="Authenticator app"
          description="Confirms sensitive changes with a 6-digit code"
          trailing={<AuthenticatorActions on={data.authenticator} />}
        />
        {data.passkeys.map((passkey) => (
          <ListRow
            key={passkey.id}
            leading={
              <Tile>
                <KeyRound />
              </Tile>
            }
            title={passkey.name ?? 'Passkey'}
            description={passkeyAdded(passkey)}
            trailing={
              <>
                <RenamePasskeyDialog passkey={passkey} />
                <RemovePasskey passkey={passkey} />
              </>
            }
          />
        ))}
      </ListCard>
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleAddPasskey}
          loading={addPasskey.isPending}
        >
          Add a passkey
        </Button>
      </div>
    </>
  )
}

/**
 * Passkeys and the authenticator app: a passkey signs in and confirms; the
 * app only confirms. Sensitive changes ask for one of them first.
 */
export function SecondStepSection() {
  const secondStep = useSecondStep()
  return (
    <section className="settings-width flex flex-col gap-3">
      <SectionHeader
        title="Passkeys and authenticator app"
        direction="column"
        caption="A passkey signs you in. Either one confirms sensitive changes."
      />
      <LoadedQuery query={secondStep} what="passkeys and authenticator app">
        {(data) => <SecondStepList data={data} />}
      </LoadedQuery>
    </section>
  )
}
