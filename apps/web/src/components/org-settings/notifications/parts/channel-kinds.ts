import { Hash, Link2, Mail, MessageSquareMore, Send, type LucideIcon } from 'lucide-react'
import {
  CHANNEL_LABEL,
  CHANNEL_MESSAGES_PER_HOUR,
  type AlertKind,
  type ChannelDetails,
  type ChannelMessageRow,
  type ChannelRow,
} from '@awaitstep/ir'
import type { ChannelKind } from '@awaitstep/ir'
import { timeAgoOrDay } from '../../../../lib/time'

export const CHANNEL_ICON: Record<ChannelKind, LucideIcon> = {
  slack: Hash,
  discord: MessageSquareMore,
  telegram: Send,
  email: Mail,
  webhook: Link2,
}

/** "Slack", "Webhook to n8n.example.com", "Email to 3 addresses". */
export function channelSubtitle({ kind, host, addressCount }: ChannelRow): string {
  if (kind === 'webhook' && host) return `Webhook to ${host}`
  if (kind === 'email' && addressCount) {
    return `Email to ${addressCount} ${addressCount === 1 ? 'address' : 'addresses'}`
  }
  return CHANNEL_LABEL[kind]
}

export function channelByline({ kind, createdByName }: ChannelDetails): string {
  return createdByName ? `${CHANNEL_LABEL[kind]}, added by ${createdByName}` : CHANNEL_LABEL[kind]
}

/** Within a sentence: "delivered yesterday". */
function when(at: string): string {
  const text = timeAgoOrDay(at)
  return text === 'Yesterday' ? 'yesterday' : text
}

export interface StatusLine {
  text: string
  failed: boolean
}

/** How a channel is doing, in one line. */
export function channelStatus({ enabled, last }: ChannelRow): StatusLine {
  if (!enabled) return { text: 'Switched off', failed: false }
  if (!last) return { text: 'Nothing sent yet', failed: false }
  if (last.status === 'delivered') return { text: `Delivered ${when(last.at)}`, failed: false }
  const failed = `Failed ${when(last.at)}`
  return { text: last.error ? `${failed}: ${last.error}` : failed, failed: true }
}

const MESSAGE_STATUS: Record<ChannelMessageRow['status'], string> = {
  waiting: 'Trying again',
  sending: 'Sending',
  delivered: 'Delivered',
  failed: 'Failed',
  not_needed: 'Not needed',
  held_back: 'Held back',
  over_limit: 'Held back',
  skipped: 'Switched off',
  expired: 'Not sent in time',
}

export function messageStatus({ status, tried }: ChannelMessageRow): StatusLine {
  if (status === 'waiting' && !tried) return { text: 'Waiting', failed: false }
  return { text: MESSAGE_STATUS[status], failed: status === 'failed' || status === 'expired' }
}

/**
 * What is wrong with a channel, from its last messages, newest first: several
 * failures in a row, or messages held back. Null while it works.
 */
export function channelTrouble(messages: readonly ChannelMessageRow[]): string | null {
  const sent = messages.filter((m) =>
    ['delivered', 'failed', 'held_back', 'over_limit'].includes(m.status),
  )
  if (sent[0]?.status === 'held_back') {
    return `This channel reached its limit of ${CHANNEL_MESSAGES_PER_HOUR} messages an hour for this kind of alert.`
  }
  if (sent[0]?.status === 'over_limit') {
    return 'The hourly limit for alert emails was reached.'
  }
  const working = sent.findIndex((m) => m.status !== 'failed')
  const failed = working === -1 ? sent.length : working
  if (failed === 0) return null
  const reason = sent[0]?.error ? `: ${sent[0].error}` : '.'
  return failed === 1
    ? `The last message failed${reason}`
    : `The last ${failed} messages failed${reason}`
}

/** The titles of an alert's steps. */
export const STEP_TITLES = ['Send to', 'If that fails', 'If both fail'] as const

/** "When a workflow run fails". */
export const ALERT_DIALOG_TITLE: Record<AlertKind, string> = {
  'run.failed': 'When a workflow run fails',
  'call.failed': 'When a function call fails',
  'api_key.expiring': 'When an access key is about to expire',
  'connection.token_expiring': 'When a Cloudflare token is about to expire',
  'connection.token_invalid': 'When a Cloudflare connection stops working',
  'audit.danger': 'When a project, workspace or workflow is deleted or taken down',
  'audit.key': 'When an access key, connection or variable changes',
  'audit.access': 'When someone’s access or an organization setting changes',
  'audit.deploy': 'When a workflow or function is deployed',
  'audit.auth': 'When someone signs in or changes how they sign in',
  'audit.lock': 'When a deletion lock is turned on or off',
  'instance.changed': 'When an instance owner or an instance setting changes',
}

/** How often an alert repeats, where it is folded. */
export const ALERT_REPEATS: Partial<Record<AlertKind, string>> = {
  'run.failed': 'At most one alert an hour per failing workflow.',
  'call.failed': 'At most one alert an hour per failing function.',
}
