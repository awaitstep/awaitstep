import { useId, useState } from 'react'
import { BellRing, Plus, X } from 'lucide-react'
import {
  AUDIT_ALERTS,
  CHANNEL_LABEL,
  MAX_ALERT_STEPS,
  type AlertChannel,
  type AlertKind,
  type AlertRuleOptions,
} from '@awaitstep/ir'
import { useAlertRule, useSaveAlertRule } from '../../../data/dashboard/notification-channels'
import { failureLine } from '../../../lib/action-toast'
import { Badge } from '../../ui/badge'
import { Banner } from '../../ui/banner'
import type { ChannelHome } from '../../../lib/channel-home'
import { Button } from '../../ui/button'
import { ModalDialog } from '../../ui/modal-dialog'
import { SegmentedChoice } from '../../ui/segmented-choice'
import { Bone, LoadingRegion } from '../../ui/skeletons'
import { Tile } from '../../ui/tile'
import { ALERT_DIALOG_TITLE, ALERT_REPEATS, STEP_TITLES } from './parts/channel-kinds'

interface AlertRuleDialogProps {
  home: ChannelHome
  kind: AlertKind
  /** Leaves for "Add a channel": there is none to choose. */
  onAddChannel: () => void
  onClose: () => void
}

type Mode = 'default' | 'own' | 'off'

/** Where one alert goes: its channels, and up to two backups. */
export function AlertRuleDialog({ home, kind, onAddChannel, onClose }: AlertRuleDialogProps) {
  const rule = useAlertRule(home, kind)

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  if (rule.data) {
    return (
      <LoadedRuleDialog
        home={home}
        loaded={rule.data}
        onAddChannel={onAddChannel}
        onClose={onClose}
      />
    )
  }
  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      title={ALERT_DIALOG_TITLE[kind]}
      description={home.name}
      actions={
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      {rule.error ? (
        <Banner tone="warn">{failureLine(rule.error, 'Couldn’t load this alert.')}</Banner>
      ) : (
        <LoadingRegion label="Loading channels">
          <Bone className="h-20 w-full" />
        </LoadingRegion>
      )}
    </ModalDialog>
  )
}

function LoadedRuleDialog({
  home,
  loaded,
  onAddChannel,
  onClose,
}: Omit<AlertRuleDialogProps, 'kind'> & { loaded: AlertRuleOptions }) {
  // As it was opened: a later read must not make a save look like one of what it says.
  const [rule] = useState(loaded)
  const save = useSaveAlertRule(home, rule.kind)
  const [steps, setSteps] = useState<string[][]>(() =>
    rule.steps.length > 0 ? rule.steps.map((step) => step.map((c) => c.id)) : [[]],
  )
  const [mode, setMode] = useState<Mode>(() => startMode(rule))
  const noChannelsId = useId()
  const noChannels = rule.channels.length === 0
  const used = new Set(steps.flat())
  const free = rule.channels.filter((channel) => !used.has(channel.id))
  const filled = steps.filter((step) => step.length > 0)
  const canAddStep =
    steps.length < MAX_ALERT_STEPS && free.length > 0 && filled.length === steps.length
  const repeats = ALERT_REPEATS[rule.kind]

  function setStep(index: number, ids: string[]) {
    setSteps(steps.map((step, at) => (at === index ? ids : step)))
  }

  function handleAddStep() {
    setSteps([...steps, []])
  }

  function handleRemoveStep(index: number) {
    setSteps(steps.filter((_, at) => at !== index))
  }

  function handleSave() {
    save.mutate(
      { version: rule.version, steps: mode === 'own' ? filled : [], off: mode === 'off' },
      { onSuccess: onClose },
    )
  }

  function handleStop() {
    save.mutate(
      // Where a default may come later, it stays stopped.
      { version: rule.version, steps: [], off: home.followsDefaults },
      { onSuccess: onClose },
    )
  }

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      leading={
        <Tile size="lg">
          <BellRing />
        </Tile>
      }
      title={ALERT_DIALOG_TITLE[rule.kind]}
      description={home.name}
      footerStart={
        !rule.hasDefault &&
        rule.steps.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            className="text-status-error"
            disabled={save.isPending}
            onClick={handleStop}
          >
            Stop sending
          </Button>
        )
      }
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={save.isPending || (mode === 'own' && filled.length === 0)}
            onClick={handleSave}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {rule.hasDefault && (
          <SegmentedChoice
            label="Where this alert goes"
            options={[
              { value: 'default', label: 'Instance default' },
              { value: 'own', label: 'Own channels', disabled: noChannels },
              { value: 'off', label: 'Send nothing' },
            ]}
            value={mode}
            onChange={setMode}
            describedBy={noChannels ? noChannelsId : undefined}
          />
        )}
        {rule.hasDefault && noChannels && (
          <p id={noChannelsId} className="text-xs text-muted-foreground">
            You have no channels of your own yet.{' '}
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs"
              onClick={onAddChannel}
            >
              Add a channel
            </Button>
          </p>
        )}
        {mode !== 'own' && (
          <p className="text-sm text-muted-foreground">
            {mode === 'off' ? offText(rule.kind) : 'Uses the instance default.'}
          </p>
        )}
        {mode === 'own' &&
          steps.map((ids, index) => (
            <RuleStep
              key={index}
              title={STEP_TITLES[index]!}
              channels={ids.flatMap((id) => rule.channels.find((c) => c.id === id) ?? [])}
              free={free}
              onChange={(next) => setStep(index, next)}
              onRemove={index > 0 ? () => handleRemoveStep(index) : undefined}
            />
          ))}
        {mode === 'own' && canAddStep && (
          <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={handleAddStep}>
            <Plus aria-hidden="true" />
            Add a backup
          </Button>
        )}
        {repeats && <p className="text-xs text-muted-foreground">{repeats}</p>}
        {save.error && (
          <p role="alert" className="text-xs text-status-error">
            {failureLine(save.error, 'Couldn’t save the alert.')}
          </p>
        )}
      </div>
    </ModalDialog>
  )
}

/** Where it still shows up: the audit log's own alerts never reach the Inbox. */
function offText(kind: AlertKind): string {
  const isAudit = (AUDIT_ALERTS as readonly AlertKind[]).includes(kind)
  return isAudit
    ? 'No channel. The audit log still has it.'
    : 'No channel. The Inbox still gets it.'
}

/** Without a default there is nothing to choose between: its channels, or none. */
function startMode({ hasDefault, goesTo, channels }: AlertRuleOptions): Mode {
  if (!hasDefault || goesTo === 'own') return 'own'
  if (goesTo === 'off') return 'off'
  // "Set your own" is what opened it.
  return channels.length > 0 ? 'own' : 'default'
}

interface RuleStepProps {
  title: string
  channels: AlertChannel[]
  /** Channels no step uses yet. */
  free: AlertChannel[]
  onChange: (ids: string[]) => void
  /** Only a backup can be removed. */
  onRemove?: () => void
}

function RuleStep({ title, channels, free, onChange, onRemove }: RuleStepProps) {
  const ids = channels.map((channel) => channel.id)
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-2.5 rounded border border-border px-4 py-3"
    >
      <div className="flex min-h-6 items-center justify-between">
        <h3 className="text-xs font-medium text-foreground/80">{title}</h3>
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2"
            aria-label={`Remove “${title}”`}
            onClick={onRemove}
          >
            Remove
          </Button>
        )}
      </div>
      {channels.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {channels.map(({ id, name, kind, enabled }) => (
            <Badge key={id} className="max-w-full gap-1.5 py-1 pr-1 font-normal">
              <span className="truncate">{name}</span>
              <span className="text-muted-foreground">
                {enabled ? CHANNEL_LABEL[kind] : `${CHANNEL_LABEL[kind]}, off`}
              </span>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => onChange(ids.filter((other) => other !== id))}
                className="rounded-full p-0.5 hover:bg-foreground/10"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      {free.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {free.map(({ id, name }) => (
            <Button
              key={id}
              type="button"
              variant="outline"
              size="sm"
              className="h-7 max-w-full gap-1 rounded-full px-2.5 text-2xs font-normal"
              aria-label={`Add ${name}`}
              onClick={() => onChange([...ids, id])}
            >
              <Plus className="size-3" aria-hidden="true" />
              <span className="truncate">{name}</span>
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}
