import { aliasedTable, and, asc, eq, sql, type SQL } from 'drizzle-orm'
import type { TokenCrypto } from '../crypto.js'
import type {
  AlertRuleRow,
  AlertRuleSave,
  AlertRuleSetup,
  ChannelUse,
  NewNotificationChannel,
  NotificationChannelDetails,
  NotificationChannelRow,
  NotificationChannelSecrets,
  NotificationChannelStore,
  NotificationChannelUpdate,
} from '../notification-channel-types.js'
import { atomicallyReturning } from './atomic.js'
import { boundFields, insertWhereQuery } from './insert-where.js'
import { aliasedFrom, fieldOf, idList, listedRows, type Dialect } from './json-array.js'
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
  member: AnyTable
  user: AnyTable
}

/** Secrets are not saved where there is no key to encrypt them with. */
export class NoEncryptionKeyError extends Error {
  constructor() {
    super('No encryption key is set, so secrets can’t be saved')
    this.name = 'NoEncryptionKeyError'
  }
}

/**
 * `table`'s rows that belong to `owner`, an organization. Tables that hold one
 * set for a whole instance have no such column: every row of theirs does.
 */
export function ownedBy(table: AnyTable, owner: string | AnyTable | null): SQL {
  return table.organizationId ? sql`${table.organizationId} = ${owner}` : sql`1 = 1`
}

/** Whether `address` is the confirmed one of someone in the organization. */
export function memberHas(
  t: Pick<NotificationChannelTables, 'member' | 'user'>,
  organizationId: SQL | string,
  address: SQL,
): SQL {
  const m = aliasedTable(t.member, 'mm')
  const u = aliasedTable(t.user, 'mu')
  return sql`exists (select 1 from ${aliasedFrom(m)} inner join ${aliasedFrom(u)} on ${u.id} = ${m.userId} where ${m.organizationId} = ${organizationId} and ${u.emailVerified} and lower(${u.email}) = lower(${address}))`
}

/**
 * Notification channels, and which of them each alert goes to: an
 * organization's, or with tables of its own one set for a whole instance. Then
 * `organization` is the table of the one row its writes wait for, and the id
 * is that row's. Whose they are is in every WHERE, and what `config` holds is
 * answered by `forWriting` alone here.
 */
export class NotificationChannelsAdapter implements NotificationChannelStore {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: NotificationChannelTables,
    private dialect: Dialect,
    private crypto?: TokenCrypto,
    /** Whether whoever asks may still: checked by every statement as it runs. */
    private allowed: SQL = sql`1 = 1`,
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
      .where(this.owned(c, organizationId))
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
      .where(and(this.owned(c, organizationId), eq(c.id, id)))
      .limit(1)
    if (!rows[0]) return null
    const { stored, ...row } = rows[0]
    return { ...row, readable: (await readable(this.crypto, stored)) !== null }
  }

  /** A channel with its secrets, to change it or to send a test through it. */
  async forWriting(organizationId: string, id: string): Promise<NotificationChannelSecrets | null> {
    const c = this.t.notificationChannels
    const rows = await this.db
      .select({
        id: c.id,
        kind: c.kind,
        name: c.name,
        target: c.target,
        stored: c.config,
      })
      .from(c)
      .where(and(this.owned(c, organizationId), eq(c.id, id)))
      .limit(1)
    const row = rows[0]
    return row ? { ...row, secrets: await readable(this.crypto, row.stored) } : null
  }

  async outsiders(organizationId: string, addresses: string[]): Promise<string[]> {
    if (addresses.length === 0) return []
    const { listed, at } = listedRows(
      this.dialect,
      addresses.map((address) => ({ address })),
    )
    const address = at('address')
    const rows: { address: string }[] = await this.db
      .select({ address: fieldOf(address) })
      .from(listed)
      .where(sql`not ${memberHas(this.t, organizationId, address)}`)
    return rows.map((row) => row.address)
  }

  /**
   * Adds a channel, with the alerts a first one gets. The limit and "first"
   * are judged inside the unit, after the organization's row is held: two
   * added at once can't both be the 50th, or both the first.
   */
  async create(channel: NewNotificationChannel): Promise<boolean> {
    const { notificationChannels: c, notificationRules: r, organization: o } = this.t
    const { organizationId, id } = channel
    const v = this.t.notificationRuleVersions
    const other = aliasedTable(c, 'other')
    const placed = aliasedTable(r, 'placed')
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
        sql`${o.id} = ${organizationId} and ${this.allowed} and (select count(*) from ${c} where ${this.owned(c, organizationId)}) < ${channel.limit}`,
      ),
      ...channel.firstAlerts.map((kind) =>
        insertWhereQuery(
          tx,
          r,
          { id: `${id}:${kind}`, organizationId, kind, position: 1, channelId: id },
          c,
          sql`${c.id} = ${id} and ${this.owned(c, organizationId)} and not exists (select 1 from ${aliasedFrom(other)} where ${this.owned(other, organizationId)} and ${other.id} <> ${id})`,
        ),
      ),
      // An alert that was told to send nothing goes to this channel now.
      ...(v.off
        ? channel.firstAlerts.map((kind) =>
            tx
              .update(v)
              .set({ off: false, version: id })
              .where(
                and(
                  this.owned(v, organizationId),
                  eq(v.kind, kind),
                  v.off,
                  sql`exists (select 1 from ${aliasedFrom(placed)} where ${placed.id} = ${`${id}:${kind}`})`,
                ),
              )
              .returning({ id: v.version }),
          )
        : []),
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
          this.owned(c, organizationId),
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
          this.owned(c, organizationId),
          eq(c.id, id),
          // Not of an address replaced while the test was on its way.
          eq(c.config, result.stored),
        ),
      )
  }

  /** Deletes a channel; where it was a step on its own, the backups after it move up. */
  async delete(organizationId: string, id: string): Promise<{ kind: string; name: string } | null> {
    const { notificationChannels: c, notificationRules: r } = this.t
    const gone = aliasedTable(r, 'gone')
    const peer = aliasedTable(r, 'peer')
    const mine = sql`(select ${gone.position} from ${aliasedFrom(gone)} where ${this.owned(gone, organizationId)} and ${gone.channelId} = ${id} and ${gone.kind} = ${r}.kind)`
    const shared = sql`exists (select 1 from ${aliasedFrom(peer)} where ${this.owned(peer, organizationId)} and ${peer.kind} = ${r}.kind and ${peer.channelId} <> ${id} and ${peer.position} = ${mine})`
    const results = await atomicallyReturning<{ kind: string; name: string }>(this.db, (tx) => [
      this.lock(tx, organizationId),
      tx
        .update(r)
        .set({ position: sql`${r.position} - 1` })
        .where(and(this.owned(r, organizationId), sql`${r.position} > ${mine}`, sql`not ${shared}`))
        .returning({ id: r.id }),
      tx
        .delete(c)
        .where(and(this.owned(c, organizationId), eq(c.id, id)))
        .returning({ kind: c.kind, name: c.name }),
    ])
    return results[2]![0] ?? null
  }

  /** Every alert's channels, in the order they are sent; one row without a channel for an alert that is off. */
  async rules(organizationId: string): Promise<AlertRuleRow[]> {
    const { notificationChannels: c, notificationRules: r, notificationRuleVersions: v } = this.t
    const placed = this.db
      .select({
        kind: r.kind,
        position: r.position,
        addedAt: c.createdAt,
        id: c.id,
        name: c.name,
        channelKind: c.kind,
        enabled: c.enabled,
        version: v.version,
      })
      .from(r)
      .innerJoin(c, eq(c.id, r.channelId))
      .leftJoin(v, and(this.owned(v, organizationId), eq(v.kind, r.kind)))
      .where(this.owned(r, organizationId))
    const none = sql`null`
    const off = {
      kind: v.kind,
      position: sql<number>`0`,
      addedAt: none,
      id: none,
      name: none,
      channelKind: none,
      enabled: none,
      version: v.version,
    }
    const rows: PlacedRow[] = await (
      v.off
        ? placed.unionAll(
            this.db
              .select(off)
              .from(v)
              .where(and(this.owned(v, organizationId), v.off)),
          )
        : placed
    ).orderBy(sql`1`, sql`2`, sql`3`, sql`4`)
    return rows.map(({ kind, position, version, id, name, channelKind, enabled }) => ({
      kind,
      position,
      version,
      channel: id === null ? null : { id, name: name!, kind: channelKind!, enabled: enabled! },
    }))
  }

  /** One alert to edit: its version, and every channel with its step in it. */
  async ruleOptions(organizationId: string, kind: string): Promise<AlertRuleSetup> {
    const { notificationChannels: c, notificationRules: r, notificationRuleVersions: v } = this.t
    const o = this.t.organization
    const rows = await this.db
      .select({
        id: c.id,
        name: c.name,
        kind: c.kind,
        enabled: c.enabled,
        position: r.position,
        version: v.version,
        ...(v.off && { off: v.off }),
      })
      // From the one row there always is: an alert has a version without a channel too.
      .from(o)
      .leftJoin(v, and(this.owned(v, organizationId), eq(v.kind, kind)))
      .leftJoin(c, this.owned(c, organizationId))
      .leftJoin(r, and(eq(r.channelId, c.id), eq(r.kind, kind)))
      .where(and(eq(o.id, organizationId), this.allowed))
      .orderBy(asc(c.createdAt), asc(c.id))
    return {
      version: rows[0]?.version ?? null,
      off: rows[0]?.off ?? false,
      channels: rows.flatMap(({ id, name, kind, enabled, position }: Record<string, unknown>) =>
        id === null ? [] : [{ id, name, kind, enabled, position }],
      ),
    }
  }

  /** The alerts a channel is used by, each with its other channels, those switched off too. */
  async uses(organizationId: string, id: string): Promise<ChannelUse[]> {
    const { notificationChannels: c, notificationRules: r } = this.t
    const o = sql.identifier('other_rule')
    const oc = sql.identifier('other_channel')
    const rows: { kind: string; other: string | null; otherEnabled: unknown }[] = await this.db
      .select({
        kind: r.kind,
        other: sql<string | null>`${oc}.name`,
        otherEnabled: fieldOf(sql`(case when ${oc}.enabled then 1 else 0 end)`),
      })
      .from(r)
      .leftJoin(
        sql`(${r} as ${o} inner join ${c} as ${oc} on ${oc}.id = ${o}.channel_id)`,
        sql`${r.organizationId ? sql`${o}.organization_id = ${r.organizationId} and ` : sql``}${o}.kind = ${r.kind} and ${o}.channel_id <> ${r.channelId}`,
      )
      .where(and(this.owned(r, organizationId), eq(r.channelId, id)))
      .orderBy(asc(r.kind), sql`${o}.position`, sql`${oc}.name`)
    return rows.map((row) => ({ ...row, otherEnabled: Number(row.otherEnabled) > 0 }))
  }

  /**
   * Replaces where an alert goes; no steps leaves it to a shared default, or
   * stops it for good when `off`. False, and nothing
   * changed, when it was saved since `opened`, or a channel named is not the
   * organization's. All of that is judged as the alert takes its new version,
   * and the statements after it write only under that version.
   */
  async saveRule(
    organizationId: string,
    kind: string,
    { opened, version, steps, off = false }: AlertRuleSave,
  ): Promise<boolean> {
    const { notificationChannels: c, notificationRules: r, organization: o } = this.t
    const v = this.t.notificationRuleVersions
    const placed = steps.flatMap((ids, index) => ids.map((id) => ({ id, position: index + 1 })))
    const ids = placed.map((row) => row.id)
    const known =
      ids.length === 0
        ? undefined
        : sql`(select count(*) from ${c} where ${this.owned(c, organizationId)} and ${c.id} in ${idList(this.dialect, ids)}) = ${ids.length}`
    const held = (at: SQL) =>
      sql`exists (select 1 from ${v} where ${ownedBy(v, organizationId)} and ${v.kind} = ${kind} and ${at})`
    const unchanged =
      opened === null ? sql`not ${held(sql`1 = 1`)}` : held(sql`${v.version} = ${opened}`)
    const mine = held(sql`${v.version} = ${version}`)
    const [, saved] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      this.lock(tx, organizationId),
      tx
        .insert(v)
        .select(
          tx
            .select(boundFields(v, { organizationId, kind, version, off }))
            .from(o)
            .where(and(eq(o.id, organizationId), this.allowed, unchanged, known)),
        )
        .onConflictDoUpdate({
          target: v.organizationId ? [v.organizationId, v.kind] : [v.kind],
          set: v.off ? { version, off } : { version },
        })
        .returning({ id: v.version }),
      tx
        .delete(r)
        .where(and(ownedBy(r, organizationId), eq(r.kind, kind), mine))
        .returning({ id: r.id }),
      ...placed.map(({ id, position }) =>
        insertWhereQuery(
          tx,
          r,
          { id: `${id}:${kind}`, organizationId, kind, position, channelId: id },
          c,
          sql`${c.id} = ${id} and ${ownedBy(c, organizationId)} and ${mine}`,
        ),
      ),
    ])
    return saved!.length > 0
  }

  private owned(table: AnyTable, organizationId: string): SQL {
    return sql`(${ownedBy(table, organizationId)} and ${this.allowed})`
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

interface PlacedRow {
  kind: string
  position: number
  version: string | null
  id: string | null
  name: string | null
  channelKind: string | null
  enabled: boolean | null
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
