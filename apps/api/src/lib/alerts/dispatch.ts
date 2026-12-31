import { nanoid } from 'nanoid'
import type { AlertStore, ClaimedDelivery, DatabaseAdapter, DeliveryResult } from '@awaitstep/db'
import {
  ALERT_DEADLINE_MS,
  ALERT_EMAILS_PER_HOUR,
  SHARED_ALERT_EMAILS_PER_ORGANIZATION,
  CHANNEL_KINDS,
  CHANNEL_MESSAGES_PER_HOUR,
  alertMessage,
  alertsLimitedWith,
  cleanAlertFacts,
  isAlertKind,
  type AlertFacts,
  type ChannelKind,
  type ChannelSecrets,
  type ChannelTarget,
} from '@awaitstep/ir'
import { errorForLog } from '../log-error.js'
import { createLogger } from '../logger.js'
import { alertLinks } from './links.js'
import { SEND_TIMEOUT_MS, UNREADABLE } from './post.js'
import type { Alerts, ChannelSenders, ChannelSetup, RaisedAlert, SendResult } from './types.js'

const log = createLogger('alerts')

/** How long one pass sends for: it starts nothing it could not finish by then. */
const PASS_MS = 25_000
/** Longer than a try and what is written after it; past it another sender takes over. */
const LEASE_MS = 60_000
/**
 * How many are sent at once, unless an entry says otherwise. A Worker has six
 * connections that wait for an answer, and a send queued behind them runs out
 * of its own time: this leaves room for the database.
 */
const SENT_AT_ONCE = 4
/** A second try comes no sooner than this. */
const RETRY_MS = 60_000
const TRIES = 2
/** Taken this often without an answer, a delivery keeps ending its sender: it is given up. */
const MAX_CLAIMS = 4

/** How much is sent in an hour; past it a message is held back. */
export interface AlertLimits {
  /** To one channel, for the alerts that are limited together. */
  messagesPerHour: number
  /** To all of an organization's email channels, one for each address; to all shared ones together. */
  emailsPerHour: number
  /** One organization's part of `emailsPerHour` where channels are shared, so the others keep some. */
  sharedEmailsPerOrganization: number
}

const DEFAULT_LIMITS: AlertLimits = {
  messagesPerHour: CHANNEL_MESSAGES_PER_HOUR,
  emailsPerHour: ALERT_EMAILS_PER_HOUR,
  sharedEmailsPerOrganization: SHARED_ALERT_EMAILS_PER_ORGANIZATION,
}

/**
 * Stores an alert for every channel of its organization's rule, all steps at
 * once. The message's id when there is something to send; null when no
 * channel takes it, or it was told already.
 */
export async function storeAlert(
  store: AlertStore,
  alert: RaisedAlert,
  now = new Date(),
  limits: AlertLimits = DEFAULT_LIMITS,
): Promise<string | null> {
  const id = `msg_${nanoid()}`
  const at = now.getTime()
  const stored = await store.store({
    id,
    organizationId: alert.organizationId,
    kind: alert.kind,
    groupKey: alert.groupKey,
    facts: JSON.stringify(cleanAlertFacts(alert.facts)),
    now: now.toISOString(),
    deadline: new Date(at + ALERT_DEADLINE_MS).toISOString(),
    hourlyLimit: limits.messagesPerHour,
    limitedWith: alertsLimitedWith(alert.kind),
    hourlyEmailLimit: limits.emailsPerHour,
    hourlyEmailShare: Math.min(limits.sharedEmailsPerOrganization, limits.emailsPerHour),
    hourAgo: new Date(at - 60 * 60_000).toISOString(),
  })
  return stored ? id : null
}

/**
 * Sends the deliveries that are due, all of them or one message's, step by
 * step until none is left or the pass is out of time. Safe to run in several
 * places at once, and again after one died: a message may then arrive twice,
 * never not at all.
 *
 * Each that is done makes room for the next, so a slow one holds up only its
 * own place; none is claimed before it can be sent.
 */
export async function sendDueAlerts(
  store: AlertStore,
  senders: ChannelSenders,
  options: { messageId?: string; passMs?: number; atOnce?: number; membersOnly?: boolean } = {},
): Promise<void> {
  const until = Date.now() + (options.passMs ?? PASS_MS)
  const atOnce = options.atOnce ?? SENT_AT_ONCE
  const running = new Set<Promise<void>>()
  const start = (delivery: ClaimedDelivery) => {
    // One that can't be written keeps its lease and is taken again after it: the rest go on.
    const sending = deliver(store, senders, delivery, options.membersOnly)
      .catch((error: unknown) =>
        log.error('An alert’s result could not be stored', {
          messageId: delivery.messageId,
          ...errorForLog(error),
        }),
      )
      .finally(() => running.delete(sending))
    running.add(sending)
  }
  try {
    while (until - Date.now() >= SEND_TIMEOUT_MS) {
      const now = new Date()
      const due = await store.claim({
        now: now.toISOString(),
        leaseUntil: new Date(now.getTime() + LEASE_MS).toISOString(),
        limit: atOnce - running.size,
        messageId: options.messageId,
        membersOnly: options.membersOnly,
      })
      due.forEach(start)
      if (running.size === 0) return
      // What ends may also give a backup its turn.
      await Promise.race(running)
    }
  } finally {
    await Promise.all(running)
  }
}

type Outcome = Pick<DeliveryResult, 'status' | 'error' | 'nextAt'>

async function deliver(
  store: AlertStore,
  senders: ChannelSenders,
  delivery: ClaimedDelivery,
  membersOnly?: boolean,
): Promise<void> {
  const outcome = await outcomeOf(senders, delivery, membersOnly)
  if (outcome.status === 'failed') {
    log.warn('An alert was not delivered', {
      channelId: delivery.channelId,
      kind: delivery.channel.kind,
      reason: outcome.error,
    })
  }
  await store.finish({
    messageId: delivery.messageId,
    channelId: delivery.channelId,
    leaseUntil: delivery.leaseUntil,
    stored: delivery.stored,
    now: new Date().toISOString(),
    ...outcome,
  })
}

async function outcomeOf(
  senders: ChannelSenders,
  delivery: ClaimedDelivery,
  membersOnly?: boolean,
): Promise<Outcome> {
  const { channel, attempts } = delivery
  // Before "late": a backup nobody needs is that, whenever it is found.
  if (delivery.settled) return { status: 'not_needed', error: null }
  if (delivery.late) return { status: 'expired', error: null }
  if (!channel.enabled) return { status: 'skipped', error: null }
  if (attempts >= MAX_CLAIMS) return { status: 'failed', error: 'Sending was cut off.' }
  const result = await sendOne(senders, delivery, membersOnly)
  if (result.ok) return { status: 'delivered', error: null }
  if (!result.retry || attempts >= TRIES) return { status: 'failed', error: result.reason }
  const wait = Math.max(result.retryAfterMs ?? 0, RETRY_MS)
  return {
    status: 'waiting',
    error: result.reason,
    nextAt: new Date(Date.now() + wait).toISOString(),
  }
}

const NO_MEMBER: SendResult = {
  ok: false,
  reason: 'None of its addresses belong to a member of this organization.',
}

async function sendOne(
  senders: ChannelSenders,
  delivery: ClaimedDelivery,
  membersOnly?: boolean,
): Promise<SendResult> {
  const { channel, alert, messageId } = delivery
  // A store that doesn't say who is a member reaches nobody, rather than anyone.
  const reachable =
    membersOnly && channel.kind === 'email' && !delivery.shared
      ? (delivery.reachable ?? [])
      : undefined
  const stored = parsed<AlertFacts>(delivery.facts)
  const saved = parsed<ChannelTarget>(channel.target)
  const target = saved && reachable ? { ...saved, addresses: reachable } : saved
  // An email channel has none, so a new encryption key takes nothing from it.
  const secrets = channel.kind === 'email' ? {} : parsed<ChannelSecrets>(channel.secrets)
  if (!isAlertKind(alert) || !stored || !target || !secrets) return UNREADABLE
  if (reachable?.length === 0) return NO_MEMBER
  const at = new Date()
  const facts = {
    ...stored,
    ...cleanAlertFacts({
      organization: delivery.organizationName ?? undefined,
      ...(delivery.shared && { shared: true }),
    }),
  }
  return send(
    senders,
    channel.kind as ChannelKind,
    { id: delivery.channelId, target, secrets },
    { id: messageId, event: alert, facts, message: alertMessage(alert, facts, at), at },
  )
}

async function send(
  senders: ChannelSenders,
  kind: ChannelKind,
  channel: ChannelSetup,
  alert: Parameters<NonNullable<ChannelSenders[ChannelKind]>['send']>[1],
): Promise<SendResult> {
  const sender = senders[kind]
  if (!sender) {
    const reason =
      kind === 'email'
        ? 'This instance has no email service.'
        : 'This instance can’t send to this kind of channel.'
    return { ok: false, reason }
  }
  try {
    return await sender.send(channel, alert)
  } catch (error) {
    // Not the error's text: it may hold the address.
    log.error('A channel’s sender failed', {
      kind,
      name: error instanceof Error ? error.name : 'unknown',
    })
    return { ok: false, reason: 'AwaitStep couldn’t send it.', retry: true }
  }
}

function parsed<T>(json: string | null): T | null {
  if (json === null) return null
  try {
    const value: unknown = JSON.parse(json)
    return value && typeof value === 'object' ? (value as T) : null
  } catch {
    return null
  }
}

export interface AlertsOptions {
  senders: ChannelSenders
  /** The web app's origin, which links are built on. */
  webUrl?: string
  /** Hosts a webhook may use plain http on; none when left out. */
  allowsHttp?: (host: string) => boolean
  /** How many messages are sent at the same time: few by default, for a runtime that limits connections. */
  atOnce?: number
  /** In place of the usual hourly limits. */
  limits?: Partial<AlertLimits>
  /**
   * Organizations' email channels take and reach their own members alone: for an instance
   * strangers sign up to, where an address someone typed never agreed to be written to.
   */
  membersOnly?: boolean
  /** Beside the app's own store: channels shared by all organizations. */
  stores?: readonly AlertStore[]
}

/** Alerts stored in the app's database and sent from it. */
export function createAlerts(options: AlertsOptions): Alerts {
  const { senders, webUrl, allowsHttp, atOnce, membersOnly = false } = options
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const links = alertLinks(webUrl)
  const stores = (db: DatabaseAdapter) => [db.alerts, ...(options.stores ?? [])]
  /** The first store to take it, and its message there; null when none does. */
  async function place(db: DatabaseAdapter, alert: RaisedAlert) {
    const [own, ...shared] = stores(db)
    // The app's own once more: an organization may have chosen channels after it was first
    // asked, and shared ones leave the alert to those.
    for (const store of shared.length > 0 ? [own!, ...shared, own!] : [own!]) {
      try {
        const messageId = await storeAlert(store, alert, new Date(), limits)
        if (messageId) return { store, messageId }
      } catch (error) {
        failed(alert.kind)(error)
      }
    }
    return null
  }
  const failed = (kind: string) => (error: unknown) =>
    log.error('An alert was not sent', { kind, ...errorForLog(error) })
  return {
    kinds: CHANNEL_KINDS.filter((kind) => senders[kind]),
    allowsHttp: allowsHttp ?? (() => false),
    links,
    stores,
    membersOnly,
    shared: (options.stores ?? []).length > 0,
    async raise(db, alert, runInBackground) {
      const placed = await place(db, alert)
      if (!placed) return
      const { store, messageId } = placed
      const first = sendDueAlerts(store, senders, { messageId, atOnce, membersOnly }).catch(
        failed(alert.kind),
      )
      if (runInBackground) runInBackground(first)
      else await first
    },
    async store(db, alert) {
      await place(db, alert)
    },
    async sendDue(db) {
      // One after the other: `atOnce` is what the runtime can take. One that fails leaves the rest.
      let failure: { error: unknown } | undefined
      for (const store of stores(db)) {
        await sendDueAlerts(store, senders, { atOnce, membersOnly }).catch((error: unknown) => {
          failure ??= { error }
        })
      }
      if (failure) throw failure.error
    },
    test(channel, organization) {
      const at = new Date()
      const facts = cleanAlertFacts({
        organization: organization.name,
        url: organization.slug && links.notifications(organization.slug),
      })
      return send(senders, channel.kind, channel, {
        id: `test_${nanoid()}`,
        event: 'test',
        facts,
        message: alertMessage('test', facts, at),
        at,
      })
    },
  }
}
