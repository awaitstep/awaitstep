import {
  aliasedTable,
  and,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { TokenCrypto } from '../crypto.js'
import type {
  AlertStore,
  ChannelMessageRecord,
  ClaimedDelivery,
  DeliveryClaim,
  DeliveryResult,
  DueExpiryAlert,
  ExpiryAlertCheck,
  NewAlert,
} from '../notification-channel-types.js'
import { atomically, atomicallyReturning } from './atomic.js'
import { boundFields } from './insert-where.js'
import {
  aliasedFrom,
  fieldOf,
  isoText,
  jsonArrayOfValues,
  readJsonArray,
  type Dialect,
} from './json-array.js'
import { keyHomePlace } from './key-home.js'
import {
  memberHas,
  ownedBy,
  readable,
  type NotificationChannelTables,
} from './notification-channels.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface AlertTables extends NotificationChannelTables {
  projects: AnyTable
  workspaces: AnyTable
  apiKeys: AnyTable
  apiKeyProjects: AnyTable
  apiKeyWorkspaces: AnyTable
  connections: AnyTable
}

/** Channels shared by all organizations: their own tables, and when they stand in. */
export interface SharedChannels {
  /** The organizations' own choices, which go first, and what they were told. */
  notificationRules: AnyTable
  notificationRuleVersions: AnyTable
  notificationMessages: AnyTable
  /** The one row a change of the shared channels holds. */
  settings: AnyTable
}

const PURGE_BATCH = 1000
/** As many batches as one call deletes: a larger backlog waits for the next tick. */
const MAX_PURGE_BATCHES = 20

/** What counts against a channel's hourly limit: every message but those that never leave. */
const NEVER_SENT = sql.raw(`('held_back', 'over_limit', 'not_needed', 'skipped')`)
/**
 * Settled at an earlier step, so nobody needs the backup. Not so for mail over
 * the organization's limit: other alerts used that up, and a backup may still say it.
 */
const SETTLES = sql.raw(`('delivered', 'held_back')`)

/**
 * Alerts on their way to an organization's channels. Each is stored first,
 * with one delivery per channel of every step, and sent from those rows; a
 * sender claims a delivery for a while, so one that dies loses it to the next.
 * A delivery is open while `next_at` is set.
 *
 * With `shared`, the channels are one set for every organization, used for
 * the alerts one chose nothing for; `organization` stays the organizations'.
 * What they take is also noted among the organization's own messages, whose
 * unique group then lets one alert through once, whichever channels it uses.
 * Their deliveries stay when an organization goes, without its messages, so
 * that deleting it doesn't give back what it sent.
 */
export class AlertsAdapter implements AlertStore {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: AlertTables,
    private dialect: Dialect,
    private crypto?: TokenCrypto,
    private shared?: SharedChannels,
    /** Whether whoever reads `messages` may, checked as it runs. */
    private allowed: SQL = sql`1 = 1`,
  ) {}

  /**
   * Stores an alert and its deliveries as one unit. False, with nothing
   * written, when no switched-on channel takes it or its group was already
   * told.
   */
  async store(alert: NewAlert): Promise<boolean> {
    const { organizationId } = alert
    if (organizationId === null && !this.shared) return false
    const m = this.t.notificationMessages
    const d = this.t.notificationDeliveries
    const { organization: o } = this.t
    const r = aliasedTable(this.t.notificationRules, 'ar')
    const c = aliasedTable(this.t.notificationChannels, 'ac')
    const past = aliasedTable(d, 'ad')
    const used = sql`exists (select 1 from ${aliasedFrom(r)} inner join ${aliasedFrom(c)} on ${c.id} = ${r.channelId} and ${c.enabled} where ${ownedBy(r, organizationId)} and ${r.kind} = ${alert.kind})`
    const told = aliasedTable(m, 'am')
    const counts = [
      alert.limitedWith && inArray(told.kind, [...alert.limitedWith]),
      // One organization's flood must not hold back another's alert.
      this.shared && this.sameOrganization(told.organizationId, organizationId),
    ].filter((condition) => condition !== undefined)
    const counted =
      counts.length > 0
        ? sql`inner join ${aliasedFrom(told)} on ${and(eq(told.id, past.messageId), ...counts)}`
        : sql``
    const full = (channel: AnyTable) =>
      sql`(select count(*) from ${aliasedFrom(past)} ${counted} where ${past.channelId} = ${channel.id} and ${past.createdAt} > ${alert.hourAgo} and ${past.status} not in ${NEVER_SENT}) >= ${alert.hourlyLimit}`
    // Mail goes to addresses nobody asked, so it also counts for the whole organization: what was
    // sent this hour, then this alert's own channels in turn, each counted only where it still fits.
    const mail = aliasedTable(this.t.notificationChannels, 'mc')
    const beside = aliasedTable(this.t.notificationRules, 'mr')
    const mailedBy = (also: SQL) =>
      sql`(select coalesce(sum(${this.addresses(mail)}), 0) from ${aliasedFrom(mail)} inner join ${aliasedFrom(past)} on ${past.channelId} = ${mail.id} where ${ownedBy(mail, organizationId)} and ${mail.kind} = 'email' and ${past.createdAt} > ${alert.hourAgo} and ${past.messageId} <> ${alert.id} and ${past.status} not in ${NEVER_SENT} ${also})`
    const { hourlyEmailLimit: limit, hourlyEmailShare: share } = alert
    const larger = sql.raw(this.dialect === 'pg' ? 'greatest' : 'max')
    const ofOne = sql`exists (select 1 from ${aliasedFrom(told)} where ${told.id} = ${past.messageId} and ${this.sameOrganization(told.organizationId, organizationId)})`
    const ofInstance = sql`exists (select 1 from ${aliasedFrom(told)} where ${told.id} = ${past.messageId} and ${told.organizationId} is null)`
    // With shared channels the instance's own alerts have the hour's mail to themselves, and the
    // organizations have it together. Past its share one counts as if theirs were used up.
    const mailed =
      this.shared === undefined
        ? mailedBy(sql``)
        : organizationId === null
          ? mailedBy(sql`and ${ofInstance}`)
          : sql`${larger}(${mailedBy(sql`and not ${ofInstance}`)}, ${mailedBy(sql`and ${ofOne}`)} + cast(${limit - (share ?? limit)} as integer))`
    const mails = sql`select row_number() over (order by ${beside.position}, ${mail.id}), ${mail.id}, ${this.addresses(mail)} from ${aliasedFrom(mail)} inner join ${aliasedFrom(beside)} on ${beside.channelId} = ${mail.id} where ${ownedBy(beside, organizationId)} and ${beside.kind} = ${alert.kind} and ${mail.kind} = 'email' and ${mail.enabled} and not ${full(mail)}`
    // Materialized, or Postgres may read the hour's mail again for each step of the count.
    const once = this.dialect === 'pg' ? sql`materialized ` : sql``
    const fitting = sql`with recursive mails(n, id, size) as ${once}(${mails}), counted(n, id, total, fits) as (select cast(0 as bigint), cast('' as text), cast(${mailed} as bigint), 0 union all select mails.n, mails.id, case when counted.total + mails.size <= ${alert.hourlyEmailLimit} then counted.total + mails.size else counted.total end, case when counted.total + mails.size <= ${alert.hourlyEmailLimit} then 1 else 0 end from counted inner join mails on mails.n = counted.n + 1) select id from counted where fits = 1`
    const over = sql`(${c.kind} = 'email' and ${c.id} not in (${fitting}))`
    const message = {
      id: alert.id,
      organizationId,
      kind: alert.kind,
      groupKey: alert.groupKey,
      facts: alert.facts,
      createdAt: alert.now,
      deadline: alert.deadline,
    }
    const delivery = {
      messageId: alert.id,
      channelId: '',
      position: 0,
      status: 'waiting',
      attempts: 0,
      nextAt: null,
      error: null,
      createdAt: alert.now,
      updatedAt: alert.now,
    }
    // The organizations' own messages say who was told, for shared channels too.
    const note = this.shared && organizationId !== null ? this.shared.notificationMessages : null
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const add = (tx: any, to: AnyTable, from: AnyTable, where: SQL | undefined) =>
      tx
        .insert(to)
        .select(tx.select(boundFields(to, message)).from(from).where(where))
        .onConflictDoNothing({ target: [to.organizationId, to.groupKey] })
        .returning({ id: to.id })
    const takes =
      organizationId === null
        ? used
        : and(eq(o.id, organizationId), used, this.follows(o.id, alert.kind))
    const from = organizationId === null ? sql`(select 1) as one` : o
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      // Its channels can't be chosen anew between these statements.
      ...this.holdChoice(tx, organizationId),
      ...(note
        ? [add(tx, note, o, takes), add(tx, m, note, eq(note.id, alert.id))]
        : [add(tx, m, from, takes)]),
      tx
        .insert(d)
        .select(
          tx
            .select({
              ...boundFields(d, delivery),
              channelId: c.id,
              position: r.position,
              status: sql<string>`(case when ${full(c)} then 'held_back' when ${over} then 'over_limit' else 'waiting' end)`,
              nextAt: sql<string>`(case when ${full(c)} or ${over} then null else ${this.time(alert.now)} end)`,
            })
            .from(r)
            .innerJoin(c, and(eq(c.id, r.channelId), eq(c.enabled, true)))
            // Not there when this group was already told: then nothing is sent.
            .innerJoin(m, eq(m.id, alert.id))
            .where(and(ownedBy(r, organizationId), eq(r.kind, alert.kind))),
        )
        .returning({ id: d.messageId }),
    ])
    return results.at(-2)!.length > 0
  }

  /**
   * Takes the deliveries that are due: waiting ones, and those whose sender
   * ran out of time. A backup is due once every step before it is settled.
   * One statement, guarded on the row still being due, so two senders never
   * take the same one. Organizations take turns.
   */
  async claim(claim: DeliveryClaim): Promise<ClaimedDelivery[]> {
    const d = this.t.notificationDeliveries
    const due = aliasedTable(d, 'dd')
    const before = aliasedTable(d, 'db')
    const m = aliasedTable(this.t.notificationMessages, 'dm')
    const c = aliasedTable(this.t.notificationChannels, 'dc')
    const now = this.time(claim.now)
    const open = sql`exists (select 1 from ${aliasedFrom(before)} where ${before.messageId} = ${due.messageId} and ${before.position} < ${due.position} and ${before.nextAt} is not null)`
    const ofMessage = claim.messageId ? sql`and ${due.messageId} = ${claim.messageId}` : sql``
    // One organization's many slow retries must not hold up another's: whoever has the fewest
    // on their way goes first, then the oldest. Counted once, not again for each row.
    const sending = aliasedTable(d, 'ds')
    const sent = aliasedTable(this.t.notificationMessages, 'dn')
    const busy = sql`(select ${sent.organizationId} as organization_id, count(*) as places from ${aliasedFrom(sending)} inner join ${aliasedFrom(sent)} on ${sent.id} = ${sending.messageId} where ${sending.status} = 'sending' and ${sending.nextAt} > ${now} group by ${sent.organizationId}) busy`
    // Joined, so one whose organization is gone, and what it said with it, is left alone.
    const first = sql`select ${due.messageId}, ${due.channelId} from ${aliasedFrom(due)} inner join ${aliasedFrom(m)} on ${m.id} = ${due.messageId} left join ${busy} on coalesce(busy.organization_id, '') = coalesce(${m.organizationId}, '') where ${due.nextAt} <= ${now} ${ofMessage} and not ${open} order by coalesce(busy.places, 0), ${due.nextAt} limit ${claim.limit}`
    // Another sender's rows are passed over, not waited for and then found taken. Materialized, so they
    // are picked once: run again for each row, as Postgres may, it would skip its own and take them all.
    const picked =
      this.dialect === 'pg'
        ? sql`with picked as materialized (${first} for update of dd skip locked) select * from picked`
        : first
    const taken = sql`(${d.messageId}, ${d.channelId}) in (${picked})`
    const message = (value: SQL) =>
      sql`(select ${value} from ${aliasedFrom(m)} where ${m.id} = ${d.messageId})`
    const o = aliasedTable(this.t.organization, 'do')
    const organizationName = sql`(select ${o.name} from ${aliasedFrom(o)} where ${o.id} = (select ${m.organizationId} from ${aliasedFrom(m)} where ${m.id} = ${d.messageId}))`
    // Shared channels are the instance's own, whose addresses are no organization's members.
    const membersOnly = claim.membersOnly && !this.shared
    const channel = (value: SQL) =>
      sql`(select ${value} from ${aliasedFrom(c)} where ${c.id} = ${d.channelId})`
    const rows = await this.db
      .update(d)
      .set({
        status: 'sending',
        nextAt: claim.leaseUntil,
        attempts: sql`${d.attempts} + 1`,
        updatedAt: claim.now,
      })
      .where(and(sql`${d.nextAt} <= ${now}`, taken))
      .returning({
        messageId: d.messageId,
        channelId: d.channelId,
        attempts: d.attempts,
        organizationId: fieldOf(message(sql`${m.organizationId}`)),
        organizationName: fieldOf(organizationName),
        alert: fieldOf(message(sql`${m.kind}`)),
        facts: fieldOf(message(sql`${m.facts}`)),
        late: fieldOf(message(sql`(case when ${m.deadline} <= ${now} then 1 else 0 end)`)),
        settled: fieldOf(
          sql`(select count(*) from ${aliasedFrom(before)} where ${before.messageId} = ${d.messageId} and ${before.position} < ${d.position} and ${before.status} in ${SETTLES})`,
        ),
        kind: fieldOf(channel(sql`${c.kind}`)),
        enabled: fieldOf(channel(sql`(case when ${c.enabled} then 1 else 0 end)`)),
        target: fieldOf(channel(sql`${c.target}`)),
        config: fieldOf(channel(sql`${c.config}`)),
        // Judged as it is claimed: who left since the channel was saved gets nothing more.
        ...(membersOnly && {
          reachable: fieldOf(this.reachable(d.channelId, message(sql`${m.organizationId}`))),
        }),
      })
    return Promise.all(
      (rows as ClaimedRow[]).map(async (row) => ({
        messageId: row.messageId,
        channelId: row.channelId,
        attempts: row.attempts,
        leaseUntil: claim.leaseUntil,
        organizationId: row.organizationId,
        organizationName: row.organizationName,
        shared: this.shared !== undefined,
        alert: row.alert,
        facts: row.facts,
        late: Number(row.late) > 0,
        settled: Number(row.settled) > 0,
        channel: {
          kind: row.kind,
          enabled: Number(row.enabled) > 0,
          target: row.target,
          secrets: await readable(this.crypto, row.config),
        },
        stored: row.config,
        ...(membersOnly &&
          row.kind === 'email' && { reachable: readJsonArray<string>(row.reachable) }),
      })),
    )
  }

  /**
   * Writes how a claimed delivery went. Once that is final its channel shows
   * it, unless the claim ran out or the channel was set up anew meanwhile;
   * first, while the delivery still says it is claimed.
   */
  async finish(result: DeliveryResult): Promise<void> {
    const d = this.t.notificationDeliveries
    const c = this.t.notificationChannels
    const sent = result.status === 'delivered' || result.status === 'failed'
    const claimed = and(
      eq(d.messageId, result.messageId),
      eq(d.channelId, result.channelId),
      eq(d.status, 'sending'),
      eq(d.nextAt, result.leaseUntil),
    )
    await atomically(this.db, (tx) => [
      ...(sent
        ? [
            tx
              .update(c)
              .set({ lastStatus: result.status, lastError: result.error, lastSentAt: result.now })
              .where(
                and(
                  eq(c.id, result.channelId),
                  eq(c.config, result.stored),
                  exists(tx.select({ id: d.channelId }).from(d).where(claimed)),
                ),
              ),
          ]
        : []),
      tx
        .update(d)
        .set({
          status: result.status,
          error: result.error,
          nextAt: result.status === 'waiting' ? result.nextAt : null,
          updatedAt: result.now,
        })
        .where(claimed),
    ])
  }

  /** A channel's last messages, newest first; one that was never needed is left out. */
  async messages(
    organizationId: string,
    channelId: string,
    limit: number,
  ): Promise<ChannelMessageRecord[]> {
    const { notificationDeliveries: d, notificationMessages: m, notificationChannels: c } = this.t
    return this.db
      .select({
        messageId: d.messageId,
        alert: m.kind,
        facts: m.facts,
        status: d.status,
        attempts: d.attempts,
        error: d.error,
        at: d.updatedAt,
      })
      .from(d)
      .innerJoin(m, eq(m.id, d.messageId))
      .innerJoin(c, and(eq(c.id, d.channelId), ownedBy(c, organizationId), this.allowed))
      .where(and(eq(d.channelId, channelId), ne(d.status, 'not_needed')))
      .orderBy(desc(d.createdAt), desc(d.messageId))
      .limit(limit)
  }

  /** Live keys about to expire whose organization sends that alert and has not sent this one. */
  async expiringKeys(check: ExpiryAlertCheck): Promise<DueExpiryAlert[]> {
    const { apiKeys: k, organization: o, projects: p, workspaces: w } = this.t
    const home = keyHomePlace(this.t, k, 'ak')
    const last = this.lastWarning(k.expiresAt, check)
    const group = sql<string>`${check.alert} || ':' || ${k.id} || ':' || ${isoText(this.dialect, k.expiresAt)} || ${this.threshold(last)}`
    const rows = await this.db
      .select(this.dueFields(k, k.expiresAt, group, last))
      .from(k)
      .innerJoin(o, eq(o.id, k.organizationId))
      .leftJoin(p, sql`${p.id} = ${home.projectId}`)
      .leftJoin(w, sql`${w.id} = ${home.workspaceId}`)
      .where(
        and(
          isNull(k.revokedAt),
          // Keys only: an agent app's grant runs out by design, and the app asks again.
          eq(k.source, 'key'),
          this.untold(k.organizationId, group, k.expiresAt, check),
        ),
      )
      .limit(check.limit)
    return rows.map(dueAlert)
  }

  /** As `expiringKeys`, for the Cloudflare tokens of connections that still work. */
  async expiringConnections(check: ExpiryAlertCheck): Promise<DueExpiryAlert[]> {
    const { connections: c, organization: o, projects: p, workspaces: w } = this.t
    const last = this.lastWarning(c.tokenExpiresAt, check)
    const group = sql<string>`${check.alert} || ':' || ${c.id} || ':' || ${isoText(this.dialect, c.tokenExpiresAt)} || ${this.threshold(last)}`
    const rows = await this.db
      .select(this.dueFields(c, c.tokenExpiresAt, group, last))
      .from(c)
      .innerJoin(o, eq(o.id, c.organizationId))
      .leftJoin(p, eq(p.id, c.projectId))
      // A connection is an organization's or a project's, never a workspace's.
      .leftJoin(w, sql`1 = 0`)
      .where(
        and(
          ne(c.tokenStatus, 'invalid'),
          this.untold(c.organizationId, group, c.tokenExpiresAt, check),
        ),
      )
      .limit(check.limit)
    return rows.map(dueAlert)
  }

  /** Deletes messages from before `before`, their deliveries with them. */
  async purge(before: string): Promise<number> {
    const m = this.t.notificationMessages
    if (this.shared) await this.purgeDeliveries(before)
    let total = 0
    for (let batches = 0; batches < MAX_PURGE_BATCHES; batches++) {
      const ids = this.db
        .select({ id: m.id })
        .from(m)
        .where(lt(m.createdAt, before))
        .limit(PURGE_BATCH)
      const rows = await this.db.delete(m).where(inArray(m.id, ids)).returning({ id: m.id })
      total += rows.length
      if (rows.length < PURGE_BATCH) break
    }
    return total
  }

  /** Those of shared channels, which don't go with their messages. */
  private async purgeDeliveries(before: string): Promise<void> {
    const { notificationDeliveries: d, notificationChannels: c } = this.t
    for (let batches = 0; batches < MAX_PURGE_BATCHES; batches++) {
      const old = this.db
        .select({ id: d.messageId })
        .from(d)
        // By channel, for the index it has.
        .where(
          and(inArray(d.channelId, this.db.select({ id: c.id }).from(c)), lt(d.createdAt, before)),
        )
        .limit(PURGE_BATCH)
      const rows = await this.db
        .delete(d)
        .where(inArray(d.messageId, old))
        .returning({ id: d.messageId })
      if (rows.length < PURGE_BATCH) break
    }
  }

  /** The alerts of these shared channels, those switched off left out. */
  async defaults(): Promise<string[]> {
    if (!this.shared) return []
    const { notificationRules: r, notificationChannels: c } = this.t
    const rows: { kind: string }[] = await this.db
      .selectDistinct({ kind: r.kind })
      .from(r)
      .innerJoin(c, and(eq(c.id, r.channelId), c.enabled))
    return rows.map((row) => row.kind)
  }

  /** Shared channels take an alert only of an organization that neither chose channels for it nor stopped it. */
  private follows(organizationId: AnyTable, kind: string): SQL | undefined {
    if (!this.shared) return undefined
    const r = aliasedTable(this.shared.notificationRules, 'fr')
    const v = aliasedTable(this.shared.notificationRuleVersions, 'fv')
    return sql`not exists (select 1 from ${aliasedFrom(r)} where ${r.organizationId} = ${organizationId} and ${r.kind} = ${kind}) and not exists (select 1 from ${aliasedFrom(v)} where ${v.organizationId} = ${organizationId} and ${v.kind} = ${kind} and ${v.off})`
  }

  /** Waits for a change of the organization's or the shared channels under way, and keeps the next one waiting; alerts don't wait for each other. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private holdChoice(tx: any, organizationId: string | null) {
    // SQLite and D1 run units one at a time.
    if (this.dialect !== 'pg') return []
    const o = this.t.organization
    const s = this.shared?.settings
    return [
      ...(organizationId === null
        ? []
        : [tx.select({ id: o.id }).from(o).where(eq(o.id, organizationId)).for('share')]),
      ...(s ? [tx.select({ id: s.id }).from(s).for('share')] : []),
    ]
  }

  private sameOrganization(column: AnyTable, organizationId: string | null): SQL {
    return organizationId === null ? sql`${column} is null` : eq(column, organizationId)
  }

  private lastWarning(expiresAt: AnyTable, check: ExpiryAlertCheck): SQL {
    return sql`${expiresAt} <= ${this.time(check.lastWarnBefore)}`
  }

  private threshold(last: SQL): SQL {
    return sql`(case when ${last} then ':1d' else ':7d' end)`
  }

  private dueFields(row: AnyTable, expiresAt: AnyTable, group: SQL, last: SQL) {
    const { organization: o, projects: p, workspaces: w } = this.t
    return {
      organizationId: row.organizationId,
      groupKey: group,
      name: row.name,
      expiresAt,
      lastWarning: sql`(case when ${last} then 1 else 0 end)`,
      organizationName: o.name,
      organizationSlug: o.slug,
      projectName: p.name,
      projectSlug: p.slug,
      workspaceName: w.name,
      workspaceSlug: w.slug,
    }
  }

  /** Inside the warning, in an organization with a channel for it, and its group not stored yet. */
  private untold(
    organizationId: AnyTable,
    group: SQL,
    expiresAt: AnyTable,
    check: ExpiryAlertCheck,
  ): SQL {
    const r = aliasedTable(this.t.notificationRules, 'er')
    const c = aliasedTable(this.t.notificationChannels, 'ec')
    // Told through whichever channels it used then.
    const m = aliasedTable((this.shared ?? this.t).notificationMessages, 'em')
    return and(
      isNotNull(expiresAt),
      sql`${expiresAt} > ${this.time(check.now)}`,
      sql`${expiresAt} <= ${this.time(check.warnBefore)}`,
      sql`exists (select 1 from ${aliasedFrom(r)} inner join ${aliasedFrom(c)} on ${c.id} = ${r.channelId} and ${c.enabled} where ${ownedBy(r, organizationId)} and ${r.kind} = ${check.alert})`,
      this.follows(organizationId, check.alert),
      sql`not exists (select 1 from ${aliasedFrom(m)} where ${m.organizationId} = ${organizationId} and ${m.groupKey} = ${group})`,
    )!
  }

  /** An email channel's addresses that are a member's confirmed one, as a JSON array. */
  private reachable(channelId: AnyTable, organizationId: SQL): SQL {
    const c = aliasedTable(this.t.notificationChannels, 'rc')
    const each =
      this.dialect === 'pg'
        ? sql`json_array_elements_text(${c.target}::json -> 'addresses') as reach(value)`
        : sql`json_each(${c.target}, '$.addresses') as reach`
    const address = sql.raw('reach.value')
    return sql`(select ${jsonArrayOfValues(this.dialect, address)} from ${aliasedFrom(c)}, ${each} where ${c.id} = ${channelId} and ${c.kind} = 'email' and ${memberHas(this.t, organizationId, address)})`
  }

  /** How many addresses an email channel sends to. */
  private addresses(channel: AnyTable): SQL {
    return this.dialect === 'pg'
      ? sql`coalesce(json_array_length(cast(${channel.target} as json) -> 'addresses'), 0)`
      : sql`coalesce(json_array_length(${channel.target}, '$.addresses'), 0)`
  }

  /** A bound time where Postgres can't tell the type from a column beside it. */
  private time(iso: string): SQL {
    return this.dialect === 'pg' ? sql`cast(${iso} as timestamp)` : sql`${iso}`
  }
}

interface ClaimedRow {
  messageId: string
  channelId: string
  attempts: number
  organizationId: string | null
  organizationName: string | null
  alert: string
  facts: string
  late: number | string
  settled: number | string
  kind: string
  enabled: number | string
  target: string
  config: string
  reachable?: unknown
}

function dueAlert(row: Record<string, unknown>): DueExpiryAlert {
  const { organizationId, groupKey, name, expiresAt, lastWarning, ...place } = row
  return {
    organizationId,
    groupKey,
    name,
    expiresAt,
    lastWarning: Number(lastWarning) > 0,
    place,
  } as unknown as DueExpiryAlert
}
