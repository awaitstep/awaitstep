import type { ChannelMessageRecord, NotificationChannelRow } from '@awaitstep/db'
import {
  ALERT_KINDS,
  alertMessage,
  isAlertKind,
  type AlertChannel,
  type AlertFacts,
  type AlertRule,
  type ChannelDetails,
  type ChannelKind,
  type ChannelMessageRow,
  type ChannelRow,
  type ChannelSecrets,
  type ChannelTarget,
  type DeliveryStatus,
} from '@awaitstep/ir'
import type { NotificationChannelDetails } from '@awaitstep/db'

// A notification channel as each part of the Notifications page draws it.

function parsed<T extends object>(json: string | null): T | null {
  if (json === null) return null
  try {
    return JSON.parse(json) as T
  } catch {
    return null
  }
}

export const channelTarget = (json: string) => parsed<ChannelTarget>(json) ?? {}
/** Null when this server can't read them: the channel is then set up as if new. */
export const channelSecrets = (json: string | null) => parsed<ChannelSecrets>(json)

export function channelRow(row: NotificationChannelRow): ChannelRow {
  const target = channelTarget(row.target)
  return {
    id: row.id,
    kind: row.kind as ChannelKind,
    name: row.name,
    enabled: row.enabled,
    host: target.host ?? null,
    addressCount: target.addresses?.length ?? null,
    last:
      row.lastStatus && row.lastSentAt
        ? { status: row.lastStatus, at: row.lastSentAt, error: row.lastError }
        : null,
  }
}

export function channelDetails(row: NotificationChannelDetails): ChannelDetails {
  return {
    id: row.id,
    kind: row.kind as ChannelKind,
    name: row.name,
    enabled: row.enabled,
    target: channelTarget(row.target),
    revision: row.revision,
    // An email channel has no secrets to read.
    unreadable: row.kind !== 'email' && !row.readable,
    createdByName: row.createdByName,
  }
}

export function channelMessage(record: ChannelMessageRecord): ChannelMessageRow {
  const facts = parsed<AlertFacts>(record.facts) ?? {}
  return {
    id: record.messageId,
    title: isAlertKind(record.alert)
      ? alertMessage(record.alert, facts, new Date(record.at)).title
      : record.alert,
    status: record.status as DeliveryStatus,
    tried: record.attempts > 0,
    error: record.error,
    at: record.at,
  }
}

interface PlacedChannel {
  position: number
  channel: Omit<AlertChannel, 'kind'> & { kind: string }
}

/** Channels as an alert's steps, the first sent first. */
export function alertSteps(rows: readonly PlacedChannel[]): AlertChannel[][] {
  const steps: AlertChannel[][] = []
  for (const { position, channel } of rows) {
    ;(steps[position - 1] ??= []).push({ ...channel, kind: channel.kind as ChannelKind })
  }
  // A step whose number has no channel is not one.
  return steps.filter(Boolean)
}

/** Every alert, those that go nowhere too, in the order the page lists them. */
export function alertRules(rows: readonly (PlacedChannel & { kind: string })[]): AlertRule[] {
  return ALERT_KINDS.map((kind) => ({
    kind,
    steps: alertSteps(rows.filter((row) => row.kind === kind)),
  }))
}
