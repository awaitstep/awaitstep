import { useState } from 'react'
import { format } from 'date-fns'
import {
  MAX_CHANNEL_NAME,
  isAlertAddress,
  type ChannelKind,
  type ChannelProblem,
  type ChannelTarget,
} from '@awaitstep/ir'
import { Button } from '../../../ui/button'
import { ChipInput } from '../../../ui/chip-input'
import { FieldGroup, FormField } from '../../../ui/form-field'
import { Input } from '../../../ui/input'
import { SegmentedChoice } from '../../../ui/segmented-choice'
import {
  PRESETS,
  addressChanged,
  presetHeaders,
  type ChannelDraft,
  type HeaderDraft,
  type WebhookPreset,
} from './channel-draft'
import { ChannelHeaders } from './channel-headers'
import { problemAt } from './channel-problems'
import { SavedSecret } from './saved-secret'

const ADDRESS: Record<'slack' | 'discord' | 'webhook', { label: string; hint: string }> = {
  slack: { label: 'Webhook address', hint: 'From an incoming webhook in Slack.' },
  discord: { label: 'Webhook address', hint: 'From the channel’s Integrations in Discord.' },
  webhook: { label: 'Address', hint: 'Gets a signed POST for each message.' },
}
const PLACEHOLDER = {
  slack: 'https://hooks.slack.com/services/…',
  discord: 'https://discord.com/api/webhooks/…',
}

const PRESET_OPTIONS = (Object.keys(PRESETS) as WebhookPreset[]).map((value) => ({
  value,
  label: PRESETS[value].label,
}))

interface ChannelFieldsProps {
  kind: ChannelKind
  draft: ChannelDraft
  problems: readonly ChannelProblem[]
  /** The channel being edited; absent for a new one. */
  saved?: ChannelTarget
  /** Email goes to the organization’s members alone; absent while that is not known. */
  membersOnly?: boolean
  onChange: (change: Partial<ChannelDraft>) => void
}

/** What a channel is set up with: its name, then what its kind needs. */
export function ChannelFields({
  kind,
  draft,
  problems,
  saved,
  membersOnly,
  onChange,
}: ChannelFieldsProps) {
  const [preset, setPreset] = useState<WebhookPreset>('any')
  const error = (field: string) => problemAt(problems, field)
  const moved = addressChanged(draft, saved)
  const savedOn = saved?.savedAt && `Saved ${format(new Date(saved.savedAt), 'd MMM')}`

  function handlePreset(next: WebhookPreset) {
    setPreset(next)
    onChange({ headers: presetHeaders(next, draft.headers) })
  }

  function handleHeaders(headers: HeaderDraft[]) {
    onChange({ headers })
  }

  function handleAddresses(text: string) {
    const typed = text.split(/[\s,;]+/).filter(Boolean)
    const right = typed.filter(isAlertAddress)
    onChange({
      addresses: [...new Set([...draft.addresses, ...right])],
      // What is no address stays to be corrected.
      addressText: typed.filter((address) => !isAlertAddress(address)).join(' '),
    })
  }

  function handleRemoveAddress(address: string) {
    onChange({ addresses: draft.addresses.filter((other) => other !== address) })
  }

  function addressField(at: 'slack' | 'discord' | 'webhook') {
    const { label, hint } = ADDRESS[at]
    if (draft.url === null) {
      return (
        <FieldGroup legend={label}>
          <SavedSecret
            name={saved?.host}
            note={savedOn || 'Saved'}
            replaces="the address"
            onReplace={() => onChange({ url: '' })}
          />
        </FieldGroup>
      )
    }
    return (
      <div className="flex flex-col gap-1">
        <FormField label={saved ? 'New address' : label} hint={hint} error={error('url')}>
          <Input
            value={draft.url}
            onChange={(event) => onChange({ url: event.target.value })}
            placeholder={at === 'webhook' ? PRESETS[preset].placeholder : PLACEHOLDER[at]}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </FormField>
        {saved && (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto w-fit p-0"
            onClick={() => onChange({ url: null })}
          >
            Keep the old one
          </Button>
        )}
      </div>
    )
  }

  return (
    <>
      <FormField label="Name" error={error('name')}>
        <Input
          value={draft.name}
          maxLength={MAX_CHANNEL_NAME}
          onChange={(event) => onChange({ name: event.target.value })}
          autoFocus={!saved}
        />
      </FormField>
      {(kind === 'slack' || kind === 'discord') && addressField(kind)}
      {kind === 'telegram' && (
        <>
          {draft.botToken === null ? (
            <FieldGroup legend="Bot token">
              <SavedSecret
                note={savedOn || 'Saved'}
                replaces="the bot token"
                onReplace={() => onChange({ botToken: '' })}
              />
            </FieldGroup>
          ) : (
            <FormField label="Bot token" hint="From BotFather." error={error('botToken')}>
              <Input
                value={draft.botToken}
                onChange={(event) => onChange({ botToken: event.target.value })}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />
            </FormField>
          )}
          <FormField label="Chat ID" hint="Add the bot to the chat first." error={error('chatId')}>
            <Input
              value={draft.chatId}
              onChange={(event) => onChange({ chatId: event.target.value })}
              className="font-mono"
            />
          </FormField>
          <FormField
            label="Topic ID"
            optional
            hint="Only for a group with topics."
            error={error('topicId')}
          >
            <Input
              value={draft.topicId}
              onChange={(event) => onChange({ topicId: event.target.value })}
              className="font-mono"
            />
          </FormField>
        </>
      )}
      {kind === 'email' && (
        <FormField
          label="Email addresses"
          hint={
            membersOnly === undefined
              ? undefined
              : membersOnly
                ? 'Members of this organization only.'
                : 'They don’t need an AwaitStep account.'
          }
          error={error('addresses')}
        >
          <ChipInput
            values={draft.addresses}
            draft={draft.addressText}
            onDraftChange={(addressText) => onChange({ addressText })}
            onCommit={handleAddresses}
            onRemove={handleRemoveAddress}
          />
        </FormField>
      )}
      {kind === 'webhook' && (
        <>
          {!saved && (
            <SegmentedChoice
              label="Send to"
              options={PRESET_OPTIONS}
              value={preset}
              onChange={handlePreset}
            />
          )}
          {addressField('webhook')}
          <ChannelHeaders
            draft={draft}
            moved={moved}
            problems={problems}
            onChange={handleHeaders}
          />
        </>
      )}
      {kind !== 'email' && !saved && (
        <p className="text-xs text-muted-foreground">
          Saved encrypted. You can replace it, not view it.
        </p>
      )}
    </>
  )
}
