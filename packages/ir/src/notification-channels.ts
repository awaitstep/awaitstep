// Notification channels: where an organization's alerts go besides the Inbox,
// what each kind is set up with, and the checks its form and the API share.

import { stripUnsafeText } from './audit.js'
import type { AlertKind } from './alerts.js'

export type ChannelKind = 'slack' | 'discord' | 'telegram' | 'email' | 'webhook'

export const CHANNEL_KINDS: readonly ChannelKind[] = [
  'slack',
  'discord',
  'telegram',
  'email',
  'webhook',
]

export const CHANNEL_LABEL: Record<ChannelKind, string> = {
  slack: 'Slack',
  discord: 'Discord',
  telegram: 'Telegram',
  email: 'Email',
  webhook: 'Webhook',
}

export const MAX_CHANNELS = 50
export const MAX_CHANNEL_NAME = 60
export const MAX_CHANNEL_URL = 2_000
export const MAX_CHANNEL_ADDRESSES = 20
export const MAX_CHANNEL_HEADERS = 10
export const MAX_HEADER_NAME = 64
export const MAX_HEADER_VALUE = 2_000
/** Past it a message is recorded as held back: a brake on floods, not an exact count. */
export const CHANNEL_MESSAGES_PER_HOUR = 60
/** The same for the addresses all of an organization's alert emails go to: anyone can be named in a channel. */
export const ALERT_EMAILS_PER_HOUR = 500
/** Of those, one organization's part in channels shared by the whole instance. */
export const SHARED_ALERT_EMAILS_PER_ORGANIZATION = 250

/** A webhook header as a form or a request gives it; no value keeps the one saved. */
export interface ChannelHeaderInput {
  name: string
  value?: string
}

/** What a channel is set up with. On an edit, a secret left out stays as it is. */
export interface ChannelFields {
  /** Slack, Discord and webhook. */
  url?: string
  /** Telegram. */
  botToken?: string
  chatId?: string
  /** Telegram: the topic of a forum group. */
  topicId?: string
  /** Email. */
  addresses?: string[]
  /** Webhook: the whole list, as it is to be. */
  headers?: ChannelHeaderInput[]
}

export interface ChannelInput extends ChannelFields {
  kind: ChannelKind
  name: string
}

/** The part of a channel that may be shown: never an address with a secret in it, nor a header's value. */
export interface ChannelTarget {
  /** Webhook: the host its address is on. */
  host?: string
  chatId?: string
  topicId?: string
  addresses?: string[]
  headers?: { name: string; savedAt: string }[]
  /** When the address or the bot token was saved. */
  savedAt?: string
  /** Webhook: when its signing secret was made. */
  secretSavedAt?: string
}

/** The part that is only ever read to send: stored encrypted. */
export interface ChannelSecrets {
  url?: string
  botToken?: string
  /** Header values by name. */
  headers?: Record<string, string>
  signingSecret?: string
}

export interface ChannelProblem {
  /** The field it is about: `name`, `url`, `headers.0.value`. */
  field: string
  message: string
}

export interface ChannelCheckOptions {
  /** Hosts, with their port, a plain `http` address may name; `any` leaves that to whoever checks next. */
  httpHosts?: 'any' | ((host: string) => boolean)
  /** The channel being edited: what it leaves out is kept. */
  saved?: ChannelTarget
}

/** Header names AwaitStep or the connection sets itself. */
const OWN_HEADERS = new Set([
  'host',
  'content-type',
  'content-length',
  'transfer-encoding',
  'connection',
  'upgrade',
  'expect',
  'te',
  'trailer',
  'cookie',
  'user-agent',
])

// No control character or half a surrogate pair either: Postgres stores neither.
const EMAIL =
  /^[^\s@,;<>"\p{Cc}\p{Cs}]{1,64}@[^\s@,;<>"\p{Cc}\p{Cs}]{1,190}\.[^\s@,;<>".\p{Cc}\p{Cs}]{2,63}$/u

/** An address of the kind of an alert email, checked by shape alone. */
export function isAlertAddress(address: string): boolean {
  return EMAIL.test(address)
}

/** Each address once, however its capitals are written: one inbox gets one mail. */
function eachOnce(addresses: readonly string[]): string[] {
  const seen = new Set<string>()
  return addresses.filter((address) => {
    const key = address.toLowerCase()
    return !seen.has(key) && seen.add(key)
  })
}

function parsedUrl(text: string): URL | null {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

/** The host a webhook's address is on, with its port; null when it is no address. */
export function channelHost(url: string): string | null {
  return parsedUrl(url.trim())?.host || null
}

const FIXED_HOST: Partial<Record<ChannelKind, { hosts: string[]; path: RegExp; message: string }>> =
  {
    slack: {
      hosts: ['hooks.slack.com'],
      path: /^\/\S+/,
      message: 'Use an address that starts with https://hooks.slack.com/',
    },
    discord: {
      hosts: ['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'],
      path: /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+\/?$/,
      message: 'Use an address that starts with https://discord.com/api/webhooks/',
    },
  }

function urlProblem(kind: ChannelKind, text: string, options: ChannelCheckOptions): string | null {
  if (!text) return 'Enter an address.'
  if (text.length > MAX_CHANNEL_URL) return `Use at most ${MAX_CHANNEL_URL} characters.`
  const url = parsedUrl(text)
  if (!url || !url.host || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    return 'Enter a full address, starting with https://'
  }
  if (url.username || url.password) return 'Put the username and password in a header instead.'
  const fixed = FIXED_HOST[kind]
  if (fixed) {
    const right =
      url.protocol === 'https:' && fixed.hosts.includes(url.host) && fixed.path.test(url.pathname)
    return right ? null : fixed.message
  }
  const plainAllowed = options.httpHosts === 'any' || (options.httpHosts?.(url.host) ?? false)
  return url.protocol === 'https:' || plainAllowed ? null : 'Use an https address.'
}

/** Why a header can't have this name, or null. */
export function headerNameProblem(name: string, others: readonly string[] = []): string | null {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(name)) {
    return `Use letters, digits and hyphens, up to ${MAX_HEADER_NAME} characters.`
  }
  const lower = name.toLowerCase()
  if (OWN_HEADERS.has(lower) || lower.startsWith('x-awaitstep-')) {
    return `AwaitStep sets ${name} itself.`
  }
  return others.some((other) => other.toLowerCase() === lower) ? `You already added ${name}.` : null
}

function headerValueProblem(value: string): string | null {
  if (!value) return 'Enter a value.'
  if (value.length > MAX_HEADER_VALUE) return `Use at most ${MAX_HEADER_VALUE} characters.`
  // What fetch would refuse at send time: line breaks and anything outside Latin-1.
  return /^[\t\x20-\x7e\x80-\xff]*$/.test(value)
    ? null
    : 'Use letters, digits and common symbols, on one line.'
}

/**
 * Whether a saved channel gets a new address: every header value must then be
 * typed again. On the same host too, since another path there can be someone
 * else's; and the page, which knows only the host, can say so beforehand.
 */
export function changesAddress(saved: ChannelTarget | undefined, url: string | undefined): boolean {
  return saved !== undefined && url !== undefined
}

function headerProblems(fields: ChannelFields, saved: ChannelTarget | undefined): ChannelProblem[] {
  const headers = fields.headers ?? []
  if (headers.length > MAX_CHANNEL_HEADERS) {
    return [{ field: 'headers', message: `Use at most ${MAX_CHANNEL_HEADERS} headers.` }]
  }
  const kept = new Set(
    changesAddress(saved, fields.url)
      ? []
      : (saved?.headers ?? []).map((h) => h.name.toLowerCase()),
  )
  const problems: ChannelProblem[] = []
  headers.forEach((header, index) => {
    const others = headers.slice(0, index).map((h) => h.name)
    const name = headerNameProblem(header.name, others)
    if (name) problems.push({ field: `headers.${index}.name`, message: name })
    if (header.value === undefined && kept.has(header.name.toLowerCase())) return
    const value = headerValueProblem(header.value ?? '')
    if (value) problems.push({ field: `headers.${index}.value`, message: value })
  })
  return problems
}

/** Everything wrong with a channel's name. */
export function channelNameProblem(name: string): string | null {
  const text = stripUnsafeText(name).trim()
  if (!text) return 'Enter a name.'
  return text.length > MAX_CHANNEL_NAME ? `Use at most ${MAX_CHANNEL_NAME} characters.` : null
}

/** Everything wrong with what a channel is set up with; empty when it can be saved or tested. */
export function channelFieldProblems(
  kind: ChannelKind,
  fields: ChannelFields,
  options: ChannelCheckOptions = {},
): ChannelProblem[] {
  const { saved } = options
  const problems: ChannelProblem[] = []
  const add = (field: string, message: string | null) => {
    if (message) problems.push({ field, message })
  }
  if (kind === 'telegram') {
    if (fields.botToken !== undefined || !saved) {
      const token = fields.botToken ?? ''
      add('botToken', token ? null : 'Enter the bot token.')
      if (token && !/^\d{1,20}:[\w-]{20,200}$/.test(token)) {
        add('botToken', 'Copy the whole token from BotFather.')
      }
    }
    const chatId = fields.chatId ?? saved?.chatId ?? ''
    if (!/^(?:-?\d{1,20}|@\w{3,64})$/.test(chatId)) {
      add('chatId', chatId ? 'Use a number, or a channel’s @name.' : 'Enter the chat ID.')
    }
    if (fields.topicId && !/^\d{1,20}$/.test(fields.topicId)) add('topicId', 'Use a number.')
    return problems
  }
  if (kind === 'email') {
    const addresses = fields.addresses ?? saved?.addresses ?? []
    if (addresses.length === 0) add('addresses', 'Enter an email address.')
    if (addresses.length > MAX_CHANNEL_ADDRESSES) {
      add('addresses', `Use at most ${MAX_CHANNEL_ADDRESSES} addresses.`)
    }
    const wrong = addresses.find((address) => !isAlertAddress(address))
    if (wrong !== undefined) add('addresses', `${wrong.slice(0, 80)} isn’t an email address.`)
    return problems
  }
  if (fields.url !== undefined || !saved) {
    add('url', urlProblem(kind, (fields.url ?? '').trim(), options))
  }
  if (kind !== 'webhook') return problems
  // A new address without the list keeps none of the saved values, so the list has to come with it.
  const headers =
    fields.headers ??
    (changesAddress(saved, fields.url) ? (saved?.headers ?? []).map(({ name }) => ({ name })) : [])
  return [...problems, ...headerProblems({ ...fields, headers }, saved)]
}

export function channelProblems(
  input: ChannelInput,
  options: ChannelCheckOptions = {},
): ChannelProblem[] {
  const name = channelNameProblem(input.name)
  return [
    ...(name ? [{ field: 'name', message: name }] : []),
    ...channelFieldProblems(input.kind, input, options),
  ]
}

/**
 * What to store for a channel: `fields` over what is saved. Checked first by
 * `channelFieldProblems`; a value kept from before a new address is dropped
 * here too, so a mistake there can't send it somewhere else.
 */
export function channelStored(
  kind: ChannelKind,
  fields: ChannelFields,
  at: string,
  saved?: { target: ChannelTarget; secrets: ChannelSecrets },
): { target: ChannelTarget; secrets: ChannelSecrets } {
  const before = saved?.target ?? {}
  const secrets = saved?.secrets ?? {}
  if (kind === 'email') {
    return {
      target: { addresses: eachOnce(fields.addresses ?? before.addresses ?? []) },
      secrets: {},
    }
  }
  if (kind === 'telegram') {
    const topicId = fields.topicId ?? before.topicId
    return {
      target: {
        chatId: fields.chatId ?? before.chatId,
        ...(topicId && { topicId }),
        savedAt: fields.botToken ? at : before.savedAt,
      },
      secrets: { botToken: fields.botToken ?? secrets.botToken },
    }
  }
  const url = fields.url?.trim() ?? secrets.url ?? ''
  const savedAt = fields.url ? at : before.savedAt
  if (kind !== 'webhook') return { target: { savedAt }, secrets: { url } }
  const moved = changesAddress(saved?.target, fields.url)
  const oldNames = new Map((before.headers ?? []).map((h) => [h.name.toLowerCase(), h]))
  const headers: NonNullable<ChannelTarget['headers']> = []
  const values: Record<string, string> = {}
  for (const header of fields.headers ?? (moved ? [] : (before.headers ?? []))) {
    const { name } = header
    const typed = 'value' in header ? header.value : undefined
    const old = moved ? undefined : oldNames.get(name.toLowerCase())
    const value = typed ?? (old && secrets.headers?.[old.name])
    if (value === undefined) continue
    headers.push({ name, savedAt: typed === undefined && old ? old.savedAt : at })
    values[name] = value
  }
  return {
    target: {
      host: channelHost(url) ?? '',
      headers,
      savedAt,
      ...(before.secretSavedAt && { secretSavedAt: before.secretSavedAt }),
    },
    secrets: {
      url,
      headers: values,
      ...(secrets.signingSecret && { signingSecret: secrets.signingSecret }),
    },
  }
}

/** A channel as its row on the Notifications page. */
export interface ChannelRow {
  id: string
  kind: ChannelKind
  name: string
  enabled: boolean
  /** Webhook. */
  host: string | null
  /** Email: how many addresses. */
  addressCount: number | null
  /** How the last message or test went; null before the first. */
  last: { status: 'delivered' | 'failed'; at: string; error: string | null } | null
}

/** A channel as its own dialog shows it. */
export interface ChannelDetails {
  id: string
  kind: ChannelKind
  name: string
  enabled: boolean
  target: ChannelTarget
  /** Goes back with an edit, which is refused when another was saved since. */
  revision: number
  /** Its secrets were saved under another encryption key: it is set up anew. */
  unreadable: boolean
  /** Email: its addresses must be members' own. */
  membersOnly?: boolean
  createdByName: string | null
}

export type DeliveryStatus =
  | 'waiting'
  | 'sending'
  | 'delivered'
  | 'failed'
  | 'not_needed'
  | 'held_back'
  /** Mail the organization had no more of this hour. */
  | 'over_limit'
  | 'skipped'
  | 'expired'

/** One of a channel's last messages. */
export interface ChannelMessageRow {
  id: string
  title: string
  status: DeliveryStatus
  /** It was tried before: one that waits then waits for another try. */
  tried: boolean
  error: string | null
  at: string
}

/** A channel as an alert's row names it. */
export interface AlertChannel {
  id: string
  name: string
  kind: ChannelKind
  enabled: boolean
}

/** One alert and where it goes: a list per step, the first sent first. */
export interface AlertRule {
  kind: AlertKind
  steps: AlertChannel[][]
  /**
   * Whose channels it goes to: `own` when it has steps; `default` for those
   * the instance set for everyone, never named here; `off` when it was told
   * to send nothing; `none` when nobody chose any.
   */
  goesTo: AlertDestination
  /** Whether the instance has a default for it. */
  hasDefault: boolean
  /**
   * Goes back with a save, which is refused when another was made since; null
   * before the first, and in a list for an alert with nothing to undo.
   */
  version: string | null
}

export type AlertDestination = 'own' | 'default' | 'off' | 'none'

/** The channels, and whether alerts may go to a default when none is chosen. */
export interface ChannelList {
  data: ChannelRow[]
  sharedDefaults: boolean
}

/** What an alert still reaches once a channel is deleted. */
export interface ChannelRemoval {
  /** `toDefault`: with no channel left it goes back to the instance's default. */
  alerts: { kind: AlertKind; stillGoesTo: string[]; toDefault?: boolean }[]
}

/** An alert's own dialog: its steps, and every channel it could use. */
export interface AlertRuleOptions extends AlertRule {
  channels: AlertChannel[]
}
