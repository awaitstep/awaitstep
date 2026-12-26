import { and, asc, eq, sql, type SQL } from 'drizzle-orm'
import type { TokenCrypto } from '../crypto.js'
import type {
  AlertRuleOption,
  AlertRuleRow,
  AlertRuleSave,
  NewNotificationChannel,
  NotificationChannelDetails,
  NotificationChannelRow,
  NotificationChannelSecrets,
  NotificationChannelStore,
  NotificationChannelUpdate,
} from '../notification-channel-types.js'
import { atomicallyReturning } from './atomic.js'
import { boundFields, insertWhereQuery } from './insert-where.js'
import { idList, type Dialect } from './json-array.js'
import { lockOrganizations } from './owner-lock.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface NotificationChannelTables {
  notificationChannels: AnyTable
  notificationRules: AnyTable
  notificationRuleVersions: AnyTable
  notificationMessages: AnyTable
  notificationDeliveries: AnyTable
  organization: AnyTable
  user: AnyTable
}

/** A channel holds secrets, so none is saved where there is no key to encrypt them with. */
export class NoEncryptionKeyError extends Error {
  constructor() {
    super('No encryption key is set, so a channel’s secrets can’t be saved')
    this.name = 'NoEncryptionKeyError'
  }
}

/**
 * An organization's notification channels, and which of them each alert goes
 * to. The organization is in every WHERE, and what `config` holds is answered
 * by `forWriting` alone here.
 */
export class NotificationChannelsAdapter implements NotificationChannelStore {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: NotificationChannelTables,
    private dialect: Dialect,
    private crypto?: TokenCrypto,
  ) {}

  async list(organizationId: string): Promise<NotificationChannelRow[]> {
    const c = this.t.notificationChannels
    return this.db
      .select({
        id: c.id,
        kind: c.kind,
        name: c.name,
        enabled: c.enabled,
        target: c.target,
        lastStatus: c.lastStatus,
        lastError: c.lastError,
        lastSentAt: c.lastSentAt,
      })
      .from(c)
      .where(eq(c.organizationId, organizationId))
      .orderBy(asc(c.createdAt), asc(c.id))
  }

  async details(organizationId: string, id: string): Promise<NotificationChannelDetails | null> {
    const { notificationChannels: c, user: u } = this.t
    const rows = await this.db
      .select({
        id: c.id,
        kind: c.kind,
        name: c.name,
        enabled: c.enabled,
        target: c.target,
        revision: c.revision,
        stored: c.config,
        createdByName: u.name,
      })
      .from(c)
      .leftJoin(u, eq(u.id, c.createdBy))
      .where(and(eq(c.organizationId, organizationId), eq(c.id, id)))
      .limit(1)
    if (!rows[0]) return null
    const { stored, ...row } = rows[0]
    return { ...row, readable: (await readable(this.crypto, stored)) !== null }
  }

  /** A channel with its secrets, to change it or to send a test through it. */
  async forWriting(organizationId: string, id: string): Promise<NotificationChannelSecrets | null> {
    const { notificationChannels: c, organization: o } = this.t
    const rows = await this.db
      .select({
        id: c.id,
        kind: c.kind,
        name: c.name,
        target: c.target,
        stored: c.config,
        organizationName: o.name,
        organizationSlug: o.slug,
      })
      .from(c)
      .innerJoin(o, eq(o.id, c.organizationId))
      .where(and(eq(c.organizationId, organizationId), eq(c.id, id)))
      .limit(1)
    const row = rows[0]
    return row ? { ...row, secrets: await readable(this.crypto, row.stored) } : null
  }

  /**
   * Adds a channel, with the alerts a first one gets. The limit and "first"
   * are judged inside the unit, after the organization's row is held: two
   * added at once can't both be the 50th, or both the first.
   */
  async create(channel: NewNotificationChannel): Promise<boolean> {
    const { notificationChannels: c, notificationRules: r, organization: o } = this.t
    const { organizationId, id } = channel
    const row = {
      id,
      organizationId,
      kind: channel.kind,
      name: channel.name,
      target: channel.target,
      config: await this.encrypted(channel.secrets),
      enabled: true,
      createdBy: channel.createdBy,
      createdAt: channel.now,
      updatedAt: channel.now,
    }
    const [, created] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      this.lock(tx, organizationId),
      insertWhereQuery(
        tx,
        c,
        row,
        o,
        sql`${o.id} = ${organizationId} and (select count(*) from ${c} where ${c.organizationId} = ${organizationId}) < ${channel.limit}`,
      ),
      ...channel.firstAlerts.map((kind) =>
        insertWhereQuery(
          tx,
          r,
          { id: `${id}:${kind}`, organizationId, kind, position: 1, channelId: id },
          c,
          sql`${c.id} = ${id} and ${c.organizationId} = ${organizationId} and not exists (select 1 from ${c} as other where other.organization_id = ${organizationId} and other.id <> ${id})`,
        ),
      ),
    ])
    return created!.length > 0
  }

  /** False when it is gone, or it changed since `opened` or `setup.stored` was read. */
  async update(
    organizationId: string,
    id: string,
    change: NotificationChannelUpdate,
  ): Promise<boolean> {
    const c = this.t.notificationChannels
    const { setup, opened } = change
    const rows = await this.db
      .update(c)
      .set({
        updatedAt: change.now,
        ...(opened !== undefined && { revision: sql`${c.revision} + 1` }),
        ...(change.name !== undefined && { name: change.name }),
        ...(change.enabled !== undefined && { enabled: change.enabled }),
        ...(setup && { target: setup.target, config: await this.encrypted(setup.secrets) }),
        // How the old address did says nothing of the new one.
        ...(setup?.clearLast && { lastStatus: null, lastError: null, lastSentAt: null }),
      })
      .where(
        and(
          eq(c.organizationId, organizationId),
          eq(c.id, id),
          opened === undefined ? undefined : eq(c.revision, opened),
          setup ? eq(c.config, setup.stored) : undefined,
        ),
      )
      .returning({ id: c.id })
    return rows.length > 0
  }

  /** How a test went. An alert's own result is written with its delivery. */
  async recordTest(
    organizationId: string,
    id: string,
    result: { error: string | null; at: string; stored: string },
  ): Promise<void> {
    const c = this.t.notificationChannels
    await this.db
      .update(c)
      .set({
        lastStatus: result.error === null ? 'delivered' : 'failed',
        lastError: result.error,
        lastSentAt: result.at,
      })
      .where(
        and(
          eq(c.organizationId, organizationId),
          eq(c.id, id),
          // Not of an address replaced while the test was on its way.
          eq(c.config, result.stored),
        ),
      )
  }

  /** Deletes a channel; where it was a step on its own, the backups after it move up. */
  async delete(organizationId: string, id: string): Promise<{ kind: string; name: string } | null> {
    const { notificationChannels: c, notificationRules: r } = this.t
    const mine = sql`(select gone.position from ${r} as gone where gone.organization_id = ${organizationId} and gone.channel_id = ${id} and gone.kind = ${r}.kind)`
    const shared = sql`exists (select 1 from ${r} as peer where peer.organization_id = ${organizationId} and peer.kind = ${r}.kind and peer.channel_id <> ${id} and peer.position = ${mine})`
    const results = await atomicallyReturning<{ kind: string; name: string }>(this.db, (tx) => [
      this.lock(tx, organizationId),
      tx
        .update(r)
        .set({ position: sql`${r.position} - 1` })
        .where(
          and(
            eq(r.organizationId, organizationId),
            sql`${r.position} > ${mine}`,
            sql`not ${shared}`,
          ),
        )
        .returning({ id: r.id }),
      tx
        .delete(c)
        .where(and(eq(c.organizationId, organizationId), eq(c.id, id)))
        .returning({ kind: c.kind, name: c.name }),
    ])
    return results[2]![0] ?? null
  }

  /** Every alert's channels, in the order they are sent. */
  async rules(organizationId: string): Promise<AlertRuleRow[]> {
    const { notificationChannels: c, notificationRules: r } = this.t
    return this.db
      .select({
        kind: r.kind,
        position: r.position,
        channel: { id: c.id, name: c.name, kind: c.kind, enabled: c.enabled },
      })
      .from(r)
      .innerJoin(c, eq(c.id, r.channelId))
      .where(eq(r.organizationId, organizationId))
      .orderBy(asc(r.kind), asc(r.position), asc(c.createdAt), asc(c.id))
  }

  /** Every channel of the organization, with its step in one alert, and that alert's version. */
  async ruleOptions(organizationId: string, kind: string): Promise<AlertRuleOption[]> {
    const { notificationChannels: c, notificationRules: r, notificationRuleVersions: v } = this.t
    return this.db
      .select({
        id: c.id,
        name: c.name,
        kind: c.kind,
        enabled: c.enabled,
        position: r.position,
        version: v.version,
      })
      .from(c)
      .leftJoin(r, and(eq(r.channelId, c.id), eq(r.kind, kind)))
      .leftJoin(v, and(eq(v.organizationId, c.organizationId), eq(v.kind, kind)))
      .where(eq(c.organizationId, organizationId))
      .orderBy(asc(c.createdAt), asc(c.id))
  }

  /** The alerts a channel is used by, each with the other channels that are switched on. */
  async uses(
    organizationId: string,
    id: string,
  ): Promise<{ kind: string; other: string | null }[]> {
    const { notificationChannels: c, notificationRules: r } = this.t
    const o = sql.identifier('other_rule')
    const oc = sql.identifier('other_channel')
    return this.db
      .select({ kind: r.kind, other: sql<string | null>`${oc}.name` })
      .from(r)
      .leftJoin(
        sql`(${r} as ${o} inner join ${c} as ${oc} on ${oc}.id = ${o}.channel_id and ${oc}.enabled)`,
        sql`${o}.organization_id = ${r.organizationId} and ${o}.kind = ${r.kind} and ${o}.channel_id <> ${r.channelId}`,
      )
      .where(and(eq(r.organizationId, organizationId), eq(r.channelId, id)))
      .orderBy(asc(r.kind), sql`${o}.position`, sql`${oc}.name`)
  }

  /**
   * Replaces where an alert goes; no steps stops it. False, and nothing
   * changed, when it was saved since `opened`, or a channel named is not the
   * organization's. All of that is judged as the alert takes its new version,
   * and the statements after it write only under that version.
   */
  async saveRule(
    organizationId: string,
    kind: string,
    { opened, version, steps }: AlertRuleSave,
  ): Promise<boolean> {
    const { notificationChannels: c, notificationRules: r, organization: o } = this.t
    const v = this.t.notificationRuleVersions
    const placed = steps.flatMap((ids, index) => ids.map((id) => ({ id, position: index + 1 })))
    const ids = placed.map((row) => row.id)
    const known =
      ids.length === 0
        ? undefined
        : sql`(select count(*) from ${c} where ${c.organizationId} = ${organizationId} and ${c.id} in ${idList(this.dialect, ids)}) = ${ids.length}`
    const held = (at: SQL) =>
      sql`exists (select 1 from ${v} where ${v.organizationId} = ${organizationId} and ${v.kind} = ${kind} and ${at})`
    const unchanged =
      opened === null ? sql`not ${held(sql`1 = 1`)}` : held(sql`${v.version} = ${opened}`)
    const mine = held(sql`${v.version} = ${version}`)
    const [, saved] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      this.lock(tx, organizationId),
      tx
        .insert(v)
        .select(
          tx
            .select(boundFields(v, { organizationId, kind, version }))
            .from(o)
            .where(and(eq(o.id, organizationId), unchanged, known)),
        )
        .onConflictDoUpdate({ target: [v.organizationId, v.kind], set: { version } })
        .returning({ id: v.version }),
      tx
        .delete(r)
        .where(and(eq(r.organizationId, organizationId), eq(r.kind, kind), mine))
        .returning({ id: r.id }),
      ...placed.map(({ id, position }) =>
        insertWhereQuery(
          tx,
          r,
          { id: `${id}:${kind}`, organizationId, kind, position, channelId: id },
          c,
          sql`${c.id} = ${id} and ${c.organizationId} = ${organizationId} and ${mine}`,
        ),
      ),
    ])
    return saved!.length > 0
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private lock(tx: any, organizationId: string) {
    const o = this.t.organization
    return lockOrganizations(this.dialect, tx, o, sql`${o.id} = ${organizationId}`)
  }

  private async encrypted(secrets: string): Promise<string> {
    if (!this.crypto) throw new NoEncryptionKeyError()
    return this.crypto.encrypt(secrets)
  }
}

/** Secrets as stored, decrypted; null when this server's key can't read them. */
export async function readable(
  crypto: TokenCrypto | undefined,
  stored: string,
): Promise<string | null> {
  if (!crypto) return null
  try {
    return await crypto.decrypt(stored)
  } catch {
    return null
  }
}
