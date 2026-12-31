import { useId, useState, type SubmitEvent } from 'react'
import { format } from 'date-fns'
import { channelHost, type ChannelDetails, type ChannelProblem } from '@awaitstep/ir'
import {
  useChannel,
  useChannelMessages,
  useNewChannelSecret,
  useTestChannel,
  useUpdateChannel,
} from '../../../data/dashboard/notification-channels'
import { failureLine } from '../../../lib/action-toast'
import { timeAgoOrDay } from '../../../lib/time'
import { cn } from '../../../lib/utils'
import { Banner } from '../../ui/banner'
import type { ChannelHome } from '../../../lib/channel-home'
import { Button } from '../../ui/button'
import { FieldGroup } from '../../ui/form-field'
import { ModalDialog } from '../../ui/modal-dialog'
import { SecretReveal } from '../../ui/secret-reveal'
import { Bone, LoadingRegion } from '../../ui/skeletons'
import { Tile } from '../../ui/tile'
import { changedFields, draftProblems, savedDraft, type ChannelDraft } from './parts/channel-draft'
import { ChannelFields } from './parts/channel-fields'
import { CHANNEL_ICON, channelByline, channelTrouble, messageStatus } from './parts/channel-kinds'
import { problemAt, refusalProblem } from './parts/channel-problems'
import { SavedSecret } from './parts/saved-secret'
import { TestResult } from './parts/test-result'
import { UncopiedSecretDialog } from './parts/uncopied-secret-dialog'
import { WebhookSecretDialog, type WebhookSecret } from './parts/webhook-secret-dialog'

interface ChannelDialogProps {
  home: ChannelHome
  /** As its row shows it, while the rest loads. */
  channel: { id: string; name: string }
  onDelete: () => void
  onClose: () => void
}

/** One channel: how it is doing, its details, and its last messages. */
export function ChannelDialog({ home, channel, onDelete, onClose }: ChannelDialogProps) {
  const details = useChannel(home, channel.id)

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  if (details.data) {
    return (
      <LoadedChannelDialog
        home={home}
        loaded={details.data}
        onDelete={onDelete}
        onClose={onClose}
      />
    )
  }
  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      title={channel.name}
      actions={
        <Button type="button" variant="outline" onClick={onClose}>
          Close
        </Button>
      }
    >
      {details.error ? (
        <Banner tone="warn">{failureLine(details.error, 'Couldn’t load this channel.')}</Banner>
      ) : (
        <LoadingRegion label="Loading channel">
          <Bone className="h-10 w-full" />
          <Bone className="h-10 w-full" />
        </LoadingRegion>
      )}
    </ModalDialog>
  )
}

function LoadedChannelDialog({
  home,
  loaded,
  onDelete,
  onClose,
}: Omit<ChannelDialogProps, 'channel'> & { loaded: ChannelDetails }) {
  // As it was opened: a later read must not make an edit look like one of what it says.
  const [channel] = useState(loaded)
  const [remade, setRemade] = useState<WebhookSecret | null>(null)
  const formId = useId()
  const messages = useChannelMessages(home, channel.id)
  const update = useUpdateChannel(home)
  const test = useTestChannel(home)
  const renew = useNewChannelSecret(home)
  const [copied, setCopied] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [draft, setDraft] = useState(() => savedDraft(channel))
  const [found, setFound] = useState<ChannelProblem[]>([])
  const { kind, target, unreadable } = channel
  // Nothing saved can be kept, so the form is that of a new one.
  const kept = unreadable ? undefined : target
  const Icon = CHANNEL_ICON[kind]

  const fields = changedFields(kind, draft, channel)
  const renamed = draft.name.trim() !== channel.name
  const trouble = messages.data && channelTrouble(messages.data)
  const problems = [
    ...found,
    ...refusalProblem(update.error, 'Couldn’t save the channel.'),
    ...refusalProblem(test.error, 'Couldn’t send the test.'),
  ]

  function handleChange(change: Partial<ChannelDraft>) {
    setDraft((current) => ({ ...current, ...change }))
    setFound([])
    update.reset()
    test.reset()
  }

  function handleTest() {
    const wrong = draftProblems(kind, draft, kept).filter((problem) => problem.field !== 'name')
    setFound(wrong)
    if (wrong.length === 0) test.mutate({ id: channel.id, fields })
  }

  /** Saved: closed, unless a signing secret still has to be copied. This form is of what was there before. */
  function handleSaved(made?: { signingSecret: string }) {
    const signingSecret = made?.signingSecret ?? (copied ? undefined : renew.data?.signingSecret)
    if (!signingSecret) return onClose()
    const host = draft.url === null ? (target.host ?? null) : channelHost(draft.url)
    setRemade({ id: channel.id, name: draft.name.trim(), host, signingSecret })
  }

  /** A new secret not copied is lost, and the old one has stopped. */
  function handleClose() {
    if (renew.data && !copied) setConfirmClose(true)
    else onClose()
  }

  function handleRenew() {
    renew.mutate(channel.id)
  }

  function handleCopied() {
    setCopied(true)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    const wrong = draftProblems(kind, draft, kept)
    setFound(wrong)
    if (wrong.length > 0) return
    if (!fields && !renamed) return handleClose()
    update.mutate(
      {
        id: channel.id,
        revision: channel.revision,
        fields,
        ...(renamed && { name: draft.name }),
      },
      { onSuccess: handleSaved },
    )
  }

  function handleOpenChange(open: boolean) {
    if (!open) handleClose()
  }

  if (remade) {
    return (
      <WebhookSecretDialog
        home={home}
        webhook={remade}
        title={`${remade.name} is saved`}
        onClose={onClose}
      />
    )
  }
  return (
    <>
      <ModalDialog
        open
        onOpenChange={handleOpenChange}
        leading={
          <Tile size="lg">
            <Icon />
          </Tile>
        }
        title={channel.name}
        description={channelByline(channel)}
        footerStart={
          <Button type="button" variant="ghost" className="text-status-error" onClick={onDelete}>
            Delete channel
          </Button>
        }
        actions={
          <>
            <Button type="button" variant="outline" disabled={test.isPending} onClick={handleTest}>
              {test.isPending ? 'Sending' : 'Send test'}
            </Button>
            <Button type="submit" form={formId} disabled={update.isPending}>
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {unreadable ? (
            <Banner tone="warn">The saved details can’t be read. Enter them again.</Banner>
          ) : (
            trouble && <Banner tone="warn">{trouble}</Banner>
          )}
          <form id={formId} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <ChannelFields
              kind={kind}
              draft={draft}
              problems={problems}
              saved={kept}
              membersOnly={channel.membersOnly}
              onChange={handleChange}
            />
          </form>
          {kind === 'webhook' && !unreadable && (
            <SigningSecret
              renewed={renew.data?.signingSecret}
              savedAt={target.secretSavedAt}
              renewing={renew.isPending}
              onRenew={handleRenew}
              onCopied={handleCopied}
            />
          )}
          <TestResult outcome={test.data} />
          {problemAt(problems, 'form') && (
            <p role="alert" className="text-xs text-status-error">
              {problemAt(problems, 'form')}
            </p>
          )}
          <LastMessages query={messages} />
        </div>
      </ModalDialog>
      {confirmClose && <UncopiedSecretDialog onOpenChange={setConfirmClose} onConfirm={onClose} />}
    </>
  )
}

interface SigningSecretProps {
  /** The new one, while this dialog is open. */
  renewed?: string
  savedAt?: string
  renewing: boolean
  onRenew: () => void
  onCopied: () => void
}

/** A webhook's signing secret: when it was made, and a new one, shown once. */
function SigningSecret({ renewed, savedAt, renewing, onRenew, onCopied }: SigningSecretProps) {
  if (renewed) {
    return (
      <SecretReveal
        label="Signing secret"
        value={renewed}
        warning="Copy it now. You won’t see it again."
        onCopied={onCopied}
      />
    )
  }
  return (
    <FieldGroup
      legend="Signing secret"
      hint="A new one replaces this now. Update your receiver."
      messageAt="end"
    >
      <SavedSecret
        note={savedAt ? `Shown once, on ${format(new Date(savedAt), 'd MMM')}` : 'Saved'}
        replaces="the signing secret"
        action="New secret"
        disabled={renewing}
        onReplace={onRenew}
      />
    </FieldGroup>
  )
}

function LastMessages({ query }: { query: ReturnType<typeof useChannelMessages> }) {
  if (!query.data || query.data.length === 0) return null
  return (
    <FieldGroup legend="Last messages">
      <ul className="flex flex-col divide-y divide-border rounded border border-border">
        {query.data.map((message) => {
          const status = messageStatus(message)
          return (
            <li
              key={message.id}
              className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 text-xs"
            >
              <span className="min-w-0 flex-1 basis-48 break-words text-foreground">
                {message.title}
              </span>
              <span
                title={message.error ?? undefined}
                className={cn(status.failed ? 'text-status-error' : 'text-muted-foreground')}
              >
                {status.text}
              </span>
              <span className="w-20 text-right text-muted-foreground">
                {timeAgoOrDay(message.at)}
              </span>
            </li>
          )
        })}
      </ul>
    </FieldGroup>
  )
}
