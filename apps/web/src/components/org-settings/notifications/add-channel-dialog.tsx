import { useId, useState, type SubmitEvent } from 'react'
import { Bell } from 'lucide-react'
import {
  CHANNEL_KINDS,
  CHANNEL_LABEL,
  channelHost,
  type ChannelKind,
  type ChannelProblem,
} from '@awaitstep/ir'
import {
  useChannelOptions,
  useCreateChannel,
  useTestNewChannel,
} from '../../../data/dashboard/notification-channels'
import type { ChannelHome } from '../../../lib/channel-home'
import { Button } from '../../ui/button'
import { CheckboxCard } from '../../ui/choice-card'
import { ModalDialog } from '../../ui/modal-dialog'
import { Tile } from '../../ui/tile'
import { TileChoice } from '../../ui/tile-choice'
import { NEW_CHANNEL, draftFields, draftProblems, type ChannelDraft } from './parts/channel-draft'
import { ChannelFields } from './parts/channel-fields'
import { CHANNEL_ICON } from './parts/channel-kinds'
import { problemAt, refusalProblem } from './parts/channel-problems'
import { TestResult } from './parts/test-result'
import { WebhookSecretDialog, type WebhookSecret } from './parts/webhook-secret-dialog'

interface AddChannelDialogProps {
  home: ChannelHome
  /** The organization has none yet: it is offered the failures. */
  first: boolean
  onClose: () => void
}

/** "Add a channel": its kind, its details and a test; a webhook ends in its signing secret, shown once. */
export function AddChannelDialog({ home, first, onClose }: AddChannelDialogProps) {
  const [added, setAdded] = useState<WebhookSecret | null>(null)
  return added ? (
    <WebhookSecretDialog
      home={home}
      webhook={added}
      title={`${added.name} is added`}
      onClose={onClose}
    />
  ) : (
    <NewChannelDialog home={home} first={first} onAdded={setAdded} onClose={onClose} />
  )
}

function NewChannelDialog({
  home,
  first,
  onAdded,
  onClose,
}: AddChannelDialogProps & { onAdded: (webhook: WebhookSecret) => void }) {
  const formId = useId()
  const blockedId = useId()
  const options = useChannelOptions(home)
  const create = useCreateChannel(home)
  const test = useTestNewChannel(home)
  const [kind, setKind] = useState<ChannelKind>('slack')
  const [draft, setDraft] = useState<ChannelDraft>(NEW_CHANNEL)
  const [failures, setFailures] = useState(true)
  const [found, setFound] = useState<ChannelProblem[]>([])
  // Set in the submit itself: a close before the mutation says it is pending would lose the secret.
  const [sending, setSending] = useState(false)

  const usable = options.data?.kinds ?? CHANNEL_KINDS
  const noEmail = !usable.includes('email')
  const problems = [
    ...found,
    ...refusalProblem(create.error, 'Couldn’t add the channel.'),
    ...refusalProblem(test.error, 'Couldn’t send the test.'),
  ]

  function startOver() {
    setFound([])
    create.reset()
    test.reset()
  }

  function handleKind(next: ChannelKind) {
    setKind(next)
    // An address or a token is one kind's own; the name stays.
    setDraft({ ...NEW_CHANNEL, name: draft.name })
    startOver()
  }

  function handleChange(change: Partial<ChannelDraft>) {
    setDraft((current) => ({ ...current, ...change }))
    startOver()
  }

  function handleTest() {
    startOver()
    const wrong = draftProblems(kind, draft).filter((problem) => problem.field !== 'name')
    setFound(wrong)
    if (wrong.length === 0) test.mutate({ kind, fields: draftFields(kind, draft) })
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (sending) return
    startOver()
    const wrong = draftProblems(kind, draft)
    setFound(wrong)
    if (wrong.length > 0) return
    setSending(true)
    const { name } = draft
    create.mutate(
      { kind, name, fields: draftFields(kind, draft), failures: first && failures },
      {
        onSuccess: ({ id, signingSecret }) =>
          signingSecret
            ? onAdded({ id, name, host: channelHost(draft.url ?? ''), signingSecret })
            : onClose(),
        onSettled: () => setSending(false),
      },
    )
  }

  function handleOpenChange(open: boolean) {
    if (!open && !sending) onClose()
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      leading={
        <Tile size="lg">
          <Bell />
        </Tile>
      }
      title="Add a channel"
      description={home.name}
      footerStart={
        <Button type="button" variant="outline" disabled={test.isPending} onClick={handleTest}>
          {test.isPending ? 'Sending' : 'Send test'}
        </Button>
      }
      actions={
        <>
          <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={sending}>
            Add channel
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate>
        <fieldset disabled={sending} className="flex min-w-0 flex-col gap-4">
          <TileChoice
            label="Kind of channel"
            options={CHANNEL_KINDS.map((value) => ({
              value,
              label: CHANNEL_LABEL[value],
              icon: CHANNEL_ICON[value],
              disabled: !usable.includes(value),
            }))}
            value={kind}
            onChange={handleKind}
            describedBy={noEmail ? blockedId : undefined}
          />
          {noEmail && (
            <p id={blockedId} className="-mt-2 text-xs text-muted-foreground">
              Email needs an email service. Ask an instance owner.
            </p>
          )}
          <ChannelFields
            // A preset is one kind's own.
            key={kind}
            kind={kind}
            draft={draft}
            problems={problems}
            membersOnly={options.data?.membersOnly}
            onChange={handleChange}
          />
          {first && (
            <CheckboxCard
              checked={failures}
              onChange={setFailures}
              title="Send failures here"
              description="Failed workflow runs and function calls."
            />
          )}
          <TestResult outcome={test.data} />
          {problemAt(problems, 'form') && (
            <p role="alert" className="text-xs text-status-error">
              {problemAt(problems, 'form')}
            </p>
          )}
        </fieldset>
      </form>
    </ModalDialog>
  )
}
