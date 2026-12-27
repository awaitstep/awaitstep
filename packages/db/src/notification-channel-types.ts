/** What a channel is stored as: `target` may be shown, `secrets` only sent with. Both JSON. */
export interface ChannelWrite {
  target: string
  secrets: string
}

export interface NewNotificationChannel extends ChannelWrite {
  id: string
  organizationId: string
  kind: string
  name: string
  createdBy: string
  now: string
  /** The most channels an organization may have. */
  limit: number
  /** Alerts to send here, only if it is the organization's first channel. */
  firstAlerts: string[]
}

export interface NotificationChannelRow {
  id: string
  kind: string
  name: string
  enabled: boolean
  target: string
  lastStatus: 'delivered' | 'failed' | null
  lastError: string | null
  lastSentAt: string | null
}

export interface NotificationChannelDetails {
  id: string
  kind: string
  name: string
  enabled: boolean
  target: string
  /** What an edit of it is guarded on. */
  revision: number
  /** False when its secrets were saved under another encryption key. */
  readable: boolean
  createdByName: string | null
}

/** A channel with its secrets: read to send, or to change it. */
export interface NotificationChannelSecrets {
  id: string
  kind: string
  name: string
  target: string
  /** Null when they can't be read: saved under another encryption key. */
  secrets: string | null
  organizationName: string
  organizationSlug: string
  /** What the row held when it was read, for `updateNotificationChannel`'s guard. */
  stored: string
}

export interface NotificationChannelUpdate {
  name?: string
  enabled?: boolean
  /** The revision an edit started from: written only while it is still that, and raised. */
  opened?: number
  /** Written only while the row still holds `stored`, the text its new value was worked out from. */
  setup?: ChannelWrite & { stored: string; clearLast: boolean }
  now: string
}

export interface AlertRuleRow {
  kind: string
  position: number
  channel: { id: string; name: string; kind: string; enabled: boolean }
}

export interface AlertRuleOption {
  id: string
  name: string
  kind: string
  enabled: boolean
  /** Its step in the alert; null when the alert does not use it. */
  position: number | null
  /** Of the alert, the same on every row: what a save is guarded on; null before the first. */
  version: string | null
}

export interface AlertRuleSave {
  /** The version the steps were edited from. */
  opened: string | null
  /** The new one: never used before. */
  version: string
  steps: string[][]
}

export interface NewAlert {
  id: string
  organizationId: string
  kind: string
  groupKey: string
  /** JSON, cleaned and without secrets. */
  facts: string
  now: string
  deadline: string
  /** A channel past this many messages since `hourAgo` holds the next one back. */
  hourlyLimit: number
  /** The kinds of alert that count toward it; all when left out. */
  limitedWith?: readonly string[]
  hourAgo: string
  /** The same for the addresses of all its organization's email channels together. */
  hourlyEmailLimit: number
}

export interface DeliveryClaim {
  now: string
  /** Until when the sender holds what it claims: after that another may send it. */
  leaseUntil: string
  limit: number
  /** Only this message's. */
  messageId?: string
}

/** A delivery someone just took to send, with all it takes to send it. */
export interface ClaimedDelivery {
  messageId: string
  channelId: string
  attempts: number
  leaseUntil: string
  organizationId: string
  /** As it is called now. */
  organizationName: string
  alert: string
  facts: string
  /** Its message is too old to send. */
  late: boolean
  /** A step before it was delivered, or held back: nobody needs the backup. */
  settled: boolean
  channel: { kind: string; enabled: boolean; target: string; secrets: string | null }
  /** What the channel's setup was stored as, for `finish`. */
  stored: string
}

export interface DeliveryResult {
  messageId: string
  channelId: string
  /** The claim's lease: a result that comes after it ran out changes nothing. */
  leaseUntil: string
  /** The claim's: the channel takes the result only while it is still set up that way. */
  stored: string
  status: 'waiting' | 'delivered' | 'failed' | 'not_needed' | 'skipped' | 'expired'
  error: string | null
  /** For `waiting`: when to try again. */
  nextAt?: string
  now: string
}

export interface ChannelMessageRecord {
  messageId: string
  alert: string
  facts: string
  status: string
  attempts: number
  error: string | null
  at: string
}

export interface ExpiryAlertCheck {
  alert: string
  now: string
  warnBefore: string
  lastWarnBefore: string
  limit: number
}

/** A key or token about to expire, in an organization that sends that alert and has not yet sent this one. */
export interface DueExpiryAlert {
  organizationId: string
  groupKey: string
  name: string
  expiresAt: string
  lastWarning: boolean
  place: AlertPlace
}

export interface AlertPlace {
  organizationName: string
  organizationSlug: string
  projectName: string | null
  projectSlug: string | null
  workspaceName: string | null
  workspaceSlug: string | null
}

/** An organization's notification channels, and which of them each alert goes to. */
export interface NotificationChannelStore {
  list(organizationId: string): Promise<NotificationChannelRow[]>
  details(organizationId: string, id: string): Promise<NotificationChannelDetails | null>
  /** With its secrets: only to change the channel, or to send a test through it. */
  forWriting(organizationId: string, id: string): Promise<NotificationChannelSecrets | null>
  /** False when the organization already has `limit` channels. */
  create(channel: NewNotificationChannel): Promise<boolean>
  /** False when it is gone, or it changed since `opened` or `setup.stored` was read. */
  update(organizationId: string, id: string, change: NotificationChannelUpdate): Promise<boolean>
  recordTest(
    organizationId: string,
    id: string,
    result: { error: string | null; at: string; stored: string },
  ): Promise<void>
  /** What was deleted; its alerts' backups move up where it was a step on its own. */
  delete(organizationId: string, id: string): Promise<{ kind: string; name: string } | null>
  rules(organizationId: string): Promise<AlertRuleRow[]>
  ruleOptions(organizationId: string, kind: string): Promise<AlertRuleOption[]>
  /** The alerts it is used by, one row for each other channel of theirs that is switched on. */
  uses(organizationId: string, id: string): Promise<{ kind: string; other: string | null }[]>
  /** False, and nothing changed, when it was saved since `opened`, or a channel named is not the organization's. */
  saveRule(organizationId: string, kind: string, rule: AlertRuleSave): Promise<boolean>
}

/** Alerts on their way to those channels: stored first, then sent from what is stored. */
export interface AlertStore {
  /** False when no channel takes it, or its group was already told. */
  store(alert: NewAlert): Promise<boolean>
  /** Takes what is due for one sender, until its lease runs out. */
  claim(claim: DeliveryClaim): Promise<ClaimedDelivery[]>
  finish(result: DeliveryResult): Promise<void>
  messages(
    organizationId: string,
    channelId: string,
    limit: number,
  ): Promise<ChannelMessageRecord[]>
  expiringKeys(check: ExpiryAlertCheck): Promise<DueExpiryAlert[]>
  expiringConnections(check: ExpiryAlertCheck): Promise<DueExpiryAlert[]>
  /** Deletes messages from before `before` (ISO); how many went. */
  purge(before: string): Promise<number>
}
