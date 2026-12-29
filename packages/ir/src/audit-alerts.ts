// What an organization's channels are told of its audit log: the groups they
// can be chosen for, and an entry's own words with what only the log may show
// left out.

import {
  auditText,
  isAuditEventCode,
  renderAuditEvent,
  type AuditActorType,
  type AuditFacts,
  type AuditKind,
} from './audit.js'

/** An audit log group as an alert of its own. */
export type AuditAlertKind = `audit.${AuditKind}`

/** Before a group's `AuditKind`: `audit.key`. */
export const AUDIT_ALERT_PREFIX = 'audit.'

export const AUDIT_ALERTS: readonly AuditAlertKind[] = [
  'audit.danger',
  'audit.key',
  'audit.access',
  'audit.deploy',
  'audit.auth',
  'audit.lock',
]

/** One audit log entry as a message carries it. */
export interface AuditChange {
  /** The catalog code: `api_key.create`. */
  event: string
  action: string
  target: string
  detail?: string
}

/** What one action did, as far as one group of the log goes. */
export interface AuditAlertFacts {
  /** A person's or an access key's name. */
  actor: string
  actorType: AuditActorType
  /** The first of them, up to `MAX_ALERT_CHANGES`. */
  changes: AuditChange[]
  /** How many there were. */
  changeCount: number
}

/** The first change, and ten more. */
export const MAX_ALERT_CHANGES = 11

/** An audit log row, as far as its words need it. */
export interface AuditAlertEntry {
  event: string
  actorName: string
  actorType: AuditActorType
  action: string
  target: string
  /** The facts its words came from, as JSON. */
  meta: string
}

/** Anything written as an address, on a domain or not: hiding a little too much does no harm. */
const EMAIL = /(?:"[^"@]*"|[^\s@<>()[\],;]+)(?:@(?:\[[^\]\s]*\]|[^\s@<>()[\],;]+))+/g
/** Drawn as nothing, so an address may be split by one. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g
const LINE_ENDS = /[\u2028\u2029]/g
/** An invite is always named by its address. */
const INVITE_EVENT = /^invitation\./
/** A row about a member, named by their address until they have a name. */
const MEMBER_EVENT = /^member\./
const SOMEONE = 'someone'

/** `text` without the addresses in it: more people read a channel than the log. */
export function hideAddresses(text: string): string {
  const line = auditText(text.replace(LINE_ENDS, ' '))
  const plain = line.replace(INVISIBLE, '')
  const hidden = plain.replace(EMAIL, '[email hidden]')
  // Only where one was found: other scripts and emoji need what is invisible.
  return hidden === plain ? line : hidden
}

function isAddress(text: string): boolean {
  return text.replace(INVISIBLE, '').replace(EMAIL, '').trim() === ''
}

function namesNobody({ event, target }: AuditAlertEntry): boolean {
  return INVITE_EVENT.test(event) || (MEMBER_EVENT.test(event) && isAddress(target))
}

/** The detail without how and from where, which the log alone keeps. */
function detailOf(entry: AuditAlertEntry): string {
  if (!isAuditEventCode(entry.event)) return ''
  try {
    const facts = JSON.parse(entry.meta) as Partial<AuditFacts>
    // What a provider answered is its own text, and may name an address of the server's.
    if (entry.event === 'workflow.takedown.forgotten') delete facts.reason
    return renderAuditEvent(entry.event, { name: '', ...facts }).detail
  } catch {
    return ''
  }
}

/** What to store of one action's entries, all by one actor and of one group. */
export function auditAlertFacts(entries: readonly AuditAlertEntry[]): AuditAlertFacts {
  const actor = entries[0]?.actorName ?? ''
  return {
    actor: isAddress(actor) ? 'Someone' : hideAddresses(actor),
    actorType: entries[0]?.actorType ?? 'user',
    changes: entries.slice(0, MAX_ALERT_CHANGES).map((entry) => {
      const detail = hideAddresses(detailOf(entry))
      return {
        event: entry.event,
        action: hideAddresses(entry.action),
        target: namesNobody(entry) ? SOMEONE : hideAddresses(entry.target),
        ...(detail && { detail }),
      }
    }),
    changeCount: entries.length,
  }
}

const sentence = (actor: string, { action, target }: AuditChange) => `${actor} ${action} ${target}`

/** An action's entries in words: the log's own sentence, and the rest below it. */
export function auditAlertWords(facts: Partial<AuditAlertFacts>): {
  title: string
  text?: string
  lines: { label: string; value: string }[]
} {
  const { actor = 'Someone', changes = [] } = facts
  const [first, ...others] = changes
  if (!first) return { title: 'Something changed in the audit log', lines: [] }
  const count = facts.changeCount ?? changes.length
  const same = others.every((change) => change.action === first.action)
  const detail =
    first.detail && others.every((change) => change.detail === first.detail)
      ? { text: first.detail }
      : {}
  if (count === 1) return { title: sentence(actor, first), ...detail, lines: [] }
  if (!same) {
    const left = count - changes.length
    return {
      title: `${sentence(actor, first)}, and ${count - 1} more ${count === 2 ? 'change' : 'changes'}`,
      ...(first.detail && { text: first.detail }),
      lines: [
        ...others.map((change) => ({
          label: 'Also',
          value: `${sentence(actor, change)}${change.detail ? ` (${change.detail})` : ''}`,
        })),
        ...(left > 0 ? [{ label: 'Also', value: `${left} more` }] : []),
      ],
    }
  }
  const named = changes.map((change) => change.target).filter((target) => target !== SOMEONE)
  if (named.length === 0) {
    return { title: `${actor} ${first.action} ${count} people`, ...detail, lines: [] }
  }
  const listed = named.slice(1)
  const left = count - named.length
  return {
    title: `${actor} ${first.action} ${named[0]} and ${count - 1} more`,
    ...detail,
    lines:
      listed.length > 0
        ? [
            {
              label: 'Also',
              value: `${listed.join(', ')}${left > 0 ? ` and ${left} more` : ''}`,
            },
          ]
        : [],
  }
}
