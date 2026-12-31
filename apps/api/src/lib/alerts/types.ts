import type { AlertStore, DatabaseAdapter } from '@awaitstep/db'
import type {
  AlertEvent,
  AlertFacts,
  AlertKind,
  AlertMessage,
  ChannelKind,
  ChannelSecrets,
  ChannelTarget,
} from '@awaitstep/ir'
import type { RunInBackground } from '../../types.js'

/** What a channel is sent through: what a page may show of it, and its secrets. */
export interface ChannelSetup {
  id: string
  target: ChannelTarget
  secrets: ChannelSecrets
}

/** An alert on its way to one channel, in words and as the facts it was written from. */
export interface OutgoingAlert {
  /** The same at every try, so a receiver can tell a repeat. */
  id: string
  event: AlertEvent
  facts: AlertFacts
  message: AlertMessage
  at: Date
}

/**
 * How a send went. `reason` is our own sentence, shown to people: never the
 * other side's text, nor an address or a token. `retry` when another try may
 * do better, `retryAfterMs` when the other side said how long to wait.
 */
export type SendResult =
  { ok: true } | { ok: false; reason: string; retry?: boolean; retryAfterMs?: number }

/** Sends to one kind of channel. It answers a failure; it does not throw one. */
export interface ChannelSender {
  send(channel: ChannelSetup, alert: OutgoingAlert): Promise<SendResult>
}

/** A kind left out can't be used here: email without a email service. */
export type ChannelSenders = Partial<Record<ChannelKind, ChannelSender>>

/** Something an organization may have a channel for. */
export interface RaisedAlert {
  kind: AlertKind
  /** Null for the instance itself. */
  organizationId: string | null
  /** What makes a repeat the same alert, told once: a workflow and an hour, a key and its warning. */
  groupKey: string
  /** The organization is named when it is sent. */
  facts: AlertFacts
}

/** Tells an organization's channels of something; what goes wrong is logged, never thrown. */
export type RaiseAlert = (db: DatabaseAdapter, alert: RaisedAlert) => Promise<void>

/** An organization's alerts, stored and sent. An entry may bring its own. */
export interface Alerts {
  /** The kinds of channel that can be used here. */
  kinds: readonly ChannelKind[]
  /** Whether a webhook on this host (with its port) may use plain http. */
  allowsHttp(host: string): boolean
  /**
   * Stores an alert, then makes the first try: inside `runInBackground` when
   * given, else before this returns.
   */
  raise(db: DatabaseAdapter, alert: RaisedAlert, runInBackground?: RunInBackground): Promise<void>
  /** Stores an alert and leaves it to `sendDue`: for many at once. */
  store(db: DatabaseAdapter, alert: RaisedAlert): Promise<void>
  /** Sends whatever is due: what a first try left, and what a sender that died had taken. */
  sendDue(db: DatabaseAdapter): Promise<void>
  /**
   * Every store alerts go through: the app's own, and those beside it whose
   * channels are shared by all organizations. The app's own when left out.
   */
  stores?(db: DatabaseAdapter): readonly AlertStore[]
  /** An organization's email channels take and reach its own members alone; anyone when left out. */
  membersOnly?: boolean
  /** Whether there are such shared channels here. */
  shared?: boolean
  /** One test message, tried once and stored nowhere. */
  test(
    channel: ChannelSetup & { kind: ChannelKind },
    /** Who can send alerts there; without a slug there is no page to link to. */
    organization: { name: string; slug?: string },
  ): Promise<SendResult>
  /** Pages an alert links to; empty when the app's address is not known. */
  links: AlertLinks
}

export interface AlertLinks {
  run(place: WorkflowSlugs, workflowId: string, runId: string): string | undefined
  runs(place: WorkflowSlugs, workflowId: string): string | undefined
  /** Where a key is managed: its workspace, its project or the organization. */
  keys(place: PlaceSlugs): string | undefined
  /** Where a Cloudflare account is managed: its project or the organization. */
  connections(place: PlaceSlugs): string | undefined
  notifications(orgSlug: string): string | undefined
  auditLog(orgSlug: string): string | undefined
}

export interface WorkflowSlugs {
  orgSlug: string
  projectSlug: string
  workspaceSlug: string
}

export interface PlaceSlugs {
  orgSlug: string
  projectSlug?: string | null
  workspaceSlug?: string | null
}
