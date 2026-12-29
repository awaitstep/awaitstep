// The alerts an organization's channels carry: what each one says, whatever
// channel it goes to, and the facts it is written from.

import { stripUnsafeText } from './audit.js'
import {
  AUDIT_ALERTS,
  auditAlertWords,
  type AuditAlertFacts,
  type AuditAlertKind,
} from './audit-alerts.js'
import { NOTIFICATION_TEXT_MAX } from './inbox.js'

/** What channels are chosen for, one rule each. */
export type AlertKind =
  | 'run.failed'
  | 'call.failed'
  | 'api_key.expiring'
  | 'connection.token_expiring'
  | 'connection.token_invalid'
  | AuditAlertKind
  | typeof INSTANCE_ALERT

/** An owner of the instance or one of its settings changed: no organization's, so only shared channels get it. */
export const INSTANCE_ALERT = 'instance.changed'

/** The alerts an organization chooses channels for. */
export const ALERT_KINDS: readonly AlertKind[] = [
  'run.failed',
  'call.failed',
  'api_key.expiring',
  'connection.token_expiring',
  'connection.token_invalid',
  ...AUDIT_ALERTS,
]

/** The same for channels shared by every organization on an instance. */
export const SHARED_ALERT_KINDS: readonly AlertKind[] = [...ALERT_KINDS, INSTANCE_ALERT]

/** The kinds "Send failures here" turns on for an organization's first channel. */
export const FAILURE_ALERTS: readonly AlertKind[] = ['run.failed', 'call.failed']

/** An alert's row on the Notifications page. */
export const ALERT_LABEL: Record<AlertKind, string> = {
  'run.failed': 'A workflow run fails',
  'call.failed': 'A function call fails',
  'api_key.expiring': 'An access key is about to expire',
  'connection.token_expiring': 'A Cloudflare token is about to expire',
  'connection.token_invalid': 'A Cloudflare connection stops working',
  'audit.danger': 'A project, workspace or workflow is deleted or taken down',
  'audit.key': 'An access key, connection or variable changes',
  'audit.access': 'Someone’s access or an organization setting changes',
  'audit.deploy': 'A workflow or function is deployed',
  'audit.auth': 'Someone signs in or changes how they sign in',
  'audit.lock': 'A deletion lock is turned on or off',
  'instance.changed': 'An instance owner or an instance setting changes',
}

export function isAlertKind(kind: string): kind is AlertKind {
  return (SHARED_ALERT_KINDS as readonly string[]).includes(kind)
}

/**
 * The alerts that share a channel's hourly limit with `kind`. Each group of the
 * audit log has its own, as changes to the instance do: routine changes must not
 * hold back a failure or a deletion.
 */
export function alertsLimitedWith(kind: AlertKind): AlertKind[] {
  const isAudit = (other: AlertKind) => (AUDIT_ALERTS as readonly AlertKind[]).includes(other)
  return isAudit(kind) || kind === INSTANCE_ALERT
    ? [kind]
    : ALERT_KINDS.filter((other) => !isAudit(other))
}

/** Send to, then a first and a second backup. */
export const MAX_ALERT_STEPS = 3
/** An alert not delivered by then is given up: it would be news no longer. */
export const ALERT_DEADLINE_MS = 30 * 60_000

/** What an alert is written from. No secrets: an error is redacted before it gets here. */
export interface AlertFacts extends Partial<AuditAlertFacts> {
  organization?: string
  /** Its channel gets the alerts of several organizations, so each names its own. */
  shared?: boolean
  project?: string
  workspace?: string
  /** The workflow, or the function a call was to. */
  workflow?: string
  step?: string
  error?: string
  runId?: string
  /** An access key's name. */
  key?: string
  /** A Cloudflare account's name. */
  account?: string
  authKind?: 'api-token' | 'oauth'
  /** ISO. */
  expiresAt?: string
  /** Which warning this is: a week ahead, or the last one. */
  lastWarning?: boolean
  /** Where its link goes; `list` when that is the runs, not the one run. */
  url?: string
  list?: boolean
}

export type AlertEvent = AlertKind | 'test'

export interface AlertMessage {
  title: string
  text?: string
  lines: { label: string; value: string }[]
  link?: { label: string; url: string }
}

/** The longest error line an alert carries. */
export const ALERT_ERROR_MAX = 300

/** An error's first line, cut to fit; redact it first. */
export function alertErrorLine(error: string): string | undefined {
  const line = error
    .split(/[\r\n]+/)
    .map((part) => stripUnsafeText(part).trim())
    .find(Boolean)
  if (!line) return undefined
  return line.length > ALERT_ERROR_MAX ? `${line.slice(0, ALERT_ERROR_MAX - 1)}…` : line
}

/** Typed names cleaned and capped, unknown ones left out: what may be stored and sent. */
export function cleanAlertFacts(facts: AlertFacts): AlertFacts {
  const entries = Object.entries(facts).flatMap(([key, value]): [string, unknown][] => {
    if (value === undefined || value === null || value === '') return []
    if (typeof value !== 'string' || key === 'url') return [[key, value]]
    if (key === 'error') {
      const line = alertErrorLine(value)
      return line ? [[key, line]] : []
    }
    return [[key, stripUnsafeText(value).slice(0, NOTIFICATION_TEXT_MAX)]]
  })
  return Object.fromEntries(entries) as AlertFacts
}

const DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

function validDate(iso: string | undefined): Date | null {
  const date = iso ? new Date(iso) : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

/** `Jan 1, 2027, 14:30 UTC`. */
function dateTime(date: Date): string {
  return `${DAY.format(date)}, ${date.toISOString().slice(11, 16)} UTC`
}

function placeOf(facts: AlertFacts): string {
  const { organization, shared, project, workspace } = facts
  return (
    [shared && organization, project, workspace].filter(Boolean).join(' · ') || organization || ''
  )
}

function link(facts: AlertFacts, label: string): Pick<AlertMessage, 'link'> {
  return facts.url ? { link: { label, url: facts.url } } : {}
}

const where = (facts: AlertFacts) => ({ label: 'Where', value: placeOf(facts) })

function failed(facts: AlertFacts, title: string, linkLabel: string): AlertMessage {
  return {
    title,
    lines: [where(facts), ...(facts.error ? [{ label: 'Error', value: facts.error }] : [])],
    ...link(facts, facts.list ? 'See runs' : linkLabel),
  }
}

/** Something that runs out: `ahead` while it works, `past` once it stopped. */
function expiring(
  facts: AlertFacts,
  now: Date,
  words: { subject: string; ahead: string; past: string; linkLabel: string },
): AlertMessage {
  const at = validDate(facts.expiresAt)
  const gone = at !== null && at.getTime() <= now.getTime()
  const when = gone
    ? 'has expired'
    : !at
      ? 'expires soon'
      : facts.lastWarning
        ? 'expires in less than a day'
        : `expires on ${DAY.format(at)}`
  return {
    title: `${words.subject} ${when}`,
    text: gone ? words.past : words.ahead,
    lines: [where(facts), ...(at ? [{ label: 'Expires', value: dateTime(at) }] : [])],
    ...link(facts, words.linkLabel),
  }
}

/** An alert in words, the same on every channel. */
export function alertMessage(event: AlertEvent, facts: AlertFacts, now: Date): AlertMessage {
  const oauth = facts.authKind === 'oauth'
  switch (event) {
    case 'run.failed':
      return failed(
        facts,
        `${facts.workflow ?? 'A workflow'} failed${facts.step ? ` at step “${facts.step}”` : ''}`,
        'See run',
      )
    case 'call.failed':
      return failed(facts, `A call to ${facts.workflow ?? 'a function'} failed`, 'See call')
    case 'api_key.expiring':
      return expiring(facts, now, {
        subject: `Access key “${facts.key ?? 'Unnamed'}”`,
        ahead: 'Anything that uses it will stop working then.',
        past: 'Anything that uses it has stopped working.',
        linkLabel: 'Review key',
      })
    case 'connection.token_expiring':
      return expiring(facts, now, {
        subject: `Cloudflare token for ${facts.account ?? 'an account'}`,
        ahead: 'Deploys to it will stop then.',
        past: 'Deploys to it have stopped.',
        linkLabel: 'Replace token',
      })
    case 'connection.token_invalid':
      return {
        title: oauth
          ? `Cloudflare account ${facts.account ?? 'in this organization'} needs reconnecting`
          : `Cloudflare token for ${facts.account ?? 'an account'} no longer works`,
        text: oauth
          ? 'Deploys to it will fail until then.'
          : 'Deploys to it will fail until the token is replaced.',
        lines: [where(facts)],
        ...link(facts, oauth ? 'Reconnect' : 'Replace token'),
      }
    case 'audit.danger':
    case 'audit.key':
    case 'audit.access':
    case 'audit.deploy':
    case 'audit.auth':
    case 'audit.lock': {
      const { lines, ...words } = auditAlertWords(facts)
      return { ...words, lines: [where(facts), ...lines], ...link(facts, 'Open audit log') }
    }
    case INSTANCE_ALERT:
      return auditAlertWords(facts)
    case 'test':
      return {
        title: 'Test message from AwaitStep',
        text: `This channel works. ${facts.organization ?? 'Your organization'} can send alerts here.`,
        lines: [],
        ...link(facts, 'Open notifications'),
      }
  }
}

/** Failures of one workflow are one alert per clock hour. */
export function alertFailureGroup(kind: AlertKind, workflowId: string, at: Date): string {
  return `${kind}:${workflowId}:${at.toISOString().slice(0, 13)}`
}
