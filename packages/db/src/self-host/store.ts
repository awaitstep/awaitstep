import { aliasedTable, and, eq, is, sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import * as pgCore from '../schema/pg/index.js'
import * as sqliteCore from '../schema/sqlite/index.js'
import { atomicallyReturning } from '../adapters/atomic.js'
import { ACTOR_NAME_MAX } from '../adapters/audit.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  isoText,
  jsonArrayOf,
  readJsonArray,
  type Dialect,
} from '../adapters/json-array.js'
import type { PersonAuditInsert } from '../types.js'
import * as pgInstance from './schema/pg.js'
import * as sqliteInstance from './schema/sqlite.js'
import type {
  InstanceOwnerInviteRow,
  InstanceOwnerRow,
  InstanceOwnersRows,
  InstanceRulesRow,
  InstanceSettingsPatch,
  InstanceSettingsRow,
  SignUpFactsRow,
} from './types.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

interface Tables {
  instanceSettings: AnyTable
  instanceOwners: AnyTable
  instanceOwnerInvites: AnyTable
  user: AnyTable
  invitation: AnyTable
  passkey: AnyTable
  organization: AnyTable
  auditEvents: AnyTable
  deployments: AnyTable
  instanceNotificationRules: AnyTable
  instanceNotificationChannels: AnyTable
}

/** The settings row's id: there is one per install. */
const ROW = 'instance'

function readList(value: unknown): string[] {
  if (typeof value !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

/** The five logging switches as saved; null when none were, or what is stored is not them. */
function readDeployLogging(value: unknown): InstanceSettingsRow['cloudflareObservability'] {
  if (typeof value !== 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const logging = parsed as Record<string, unknown>
  const keys = ['logs', 'traces', 'keepLogs', 'keepTraces', 'invocationLogs'] as const
  return Object.keys(logging).length === keys.length &&
    keys.every((key) => typeof logging[key] === 'boolean')
    ? {
        logs: logging.logs as boolean,
        traces: logging.traces as boolean,
        keepLogs: logging.keepLogs as boolean,
        keepTraces: logging.keepTraces as boolean,
        invocationLogs: logging.invocationLogs as boolean,
      }
    : null
}

function tablesFor(dialect: Dialect): Tables {
  const core = dialect === 'pg' ? pgCore : sqliteCore
  const own = dialect === 'pg' ? pgInstance : sqliteInstance
  return {
    instanceSettings: own.instanceSettings,
    instanceOwners: own.instanceOwners,
    instanceOwnerInvites: own.instanceOwnerInvites,
    user: core.user,
    invitation: core.invitation,
    passkey: core.passkey,
    organization: core.organization,
    auditEvents: core.auditEvents,
    deployments: core.deployments,
    instanceNotificationRules: own.instanceNotificationRules,
    instanceNotificationChannels: own.instanceNotificationChannels,
  }
}

/**
 * Instance settings of a self-hosted install: the one settings row, who owns
 * the install and who is invited to. Every owner-only read and write checks
 * the requester in its own `WHERE`, so a statement answers nothing to anyone
 * else. Built only by a self-hosted entry point, on the same drizzle instance
 * as the app's database adapter.
 */
export class InstanceStore {
  private t: Tables

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private dialect: Dialect = is(db.dialect, PgDialect) ? 'pg' : 'sqlite',
  ) {
    this.t = tablesFor(this.dialect)
  }

  private isOwner(userId: SQL | string): SQL {
    const o = aliasedTable(this.t.instanceOwners, 'inst_me')
    return sql`exists (select 1 from ${aliasedFrom(o)} where ${o.userId} = ${userId})`
  }

  private anyOwner(): SQL<boolean> {
    const o = aliasedTable(this.t.instanceOwners, 'inst_any')
    return sql<boolean>`exists (select 1 from ${aliasedFrom(o)})`
  }

  /** Whether the account with the lowercase `address` is an owner. */
  private ownerAt(address: string): SQL<boolean> {
    const u = aliasedTable(this.t.user, 'inst_owner_at')
    const o = aliasedTable(this.t.instanceOwners, 'inst_owner_at_row')
    return sql<boolean>`exists (select 1 from ${aliasedFrom(u)} inner join ${aliasedFrom(o)} on ${o.userId} = ${u.id} where lower(${u.email}) = ${address})`
  }

  /** Whether `userId` has a passkey or an authenticator app. */
  private withSecondStep(userId: string): SQL {
    const me = aliasedTable(this.t.user, 'inst_2fa')
    const passkey = this.t.passkey
    return sql`exists (select 1 from ${aliasedFrom(me)} where ${me.id} = ${userId} and (${me.twoFactorEnabled} or exists (select 1 from ${passkey} where ${passkey.userId} = ${me.id})))`
  }

  /** Whether an unexpired owner invite waits for `email` (an SQL expression or a lowercase string). */
  private ownerInvited(email: SQL | string, now: Date): SQL<boolean> {
    const i = aliasedTable(this.t.instanceOwnerInvites, 'inst_owner_inv')
    return sql<boolean>`exists (select 1 from ${aliasedFrom(i)} where ${i.email} = ${email} and ${i.expiresAt} > ${now.toISOString()})`
  }

  /** What a timestamp parameter is cast to inside a SELECT, where Postgres can't infer it. */
  private stampType(): SQL {
    return this.dialect === 'pg' ? sql.raw('timestamp') : sql.raw('text')
  }

  private settingsFields() {
    const s = this.t.instanceSettings
    return {
      signups: s.signups,
      allowedDomains: s.allowedDomains,
      orgCreation: s.orgCreation,
      requireSecondStep: s.requireSecondStep,
      disabledFeatures: s.disabledFeatures,
      auditLog: s.auditLog,
      registryUrl: s.registryUrl,
      cloudflareObservability: s.cloudflareObservability,
      nodeLimit: s.nodeLimit,
      setupAt: isoText(this.dialect, s.setupAt),
    }
  }

  private toSettings(row: Record<string, unknown>): InstanceSettingsRow {
    return {
      signups: row.signups === 'invited' ? 'invited' : 'open',
      allowedDomains: readList(row.allowedDomains),
      orgCreation: row.orgCreation === 'owners' ? 'owners' : 'anyone',
      requireSecondStep: Boolean(row.requireSecondStep),
      disabledFeatures: readList(row.disabledFeatures),
      auditLog: row.auditLog !== false && row.auditLog !== 0,
      registryUrl: typeof row.registryUrl === 'string' ? row.registryUrl : null,
      cloudflareObservability: readDeployLogging(row.cloudflareObservability),
      nodeLimit: typeof row.nodeLimit === 'number' ? row.nodeLimit : null,
      setupAt: (row.setupAt as string | null) ?? null,
    }
  }

  /** The rules every request is judged by, and whether anyone owns the install yet. */
  async getRules(): Promise<InstanceRulesRow | null> {
    const s = this.t.instanceSettings
    const rows = await this.db
      .select({ ...this.settingsFields(), hasOwner: fieldOf(this.anyOwner()) })
      .from(s)
      .where(eq(s.id, ROW))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return { ...this.toSettings(row), hasOwner: Boolean(row.hasOwner) }
  }

  /** What decides whether `email` may create an account: the rules, and whether an open invitation waits for it. */
  async signUpFacts(email: string, now: Date = new Date()): Promise<SignUpFactsRow | null> {
    const s = this.t.instanceSettings
    const address = email.toLowerCase()
    const i = aliasedTable(this.t.invitation, 'inst_inv')
    const invited = sql<boolean>`exists (select 1 from ${aliasedFrom(i)} where lower(${i.email}) = ${address} and ${i.status} = 'pending' and ${i.expiresAt} > ${now.toISOString()})`
    const u = aliasedTable(this.t.user, 'inst_acct')
    const hasAccount = sql<boolean>`exists (select 1 from ${aliasedFrom(u)} where lower(${u.email}) = ${address})`
    const rows = await this.db
      .select({
        signups: s.signups,
        allowedDomains: s.allowedDomains,
        invited: fieldOf(invited),
        ownerInvited: fieldOf(this.ownerInvited(address, now)),
        hasAccount: fieldOf(hasAccount),
        isOwner: fieldOf(this.ownerAt(address)),
      })
      .from(s)
      .where(eq(s.id, ROW))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      signups: row.signups === 'invited' ? 'invited' : 'open',
      allowedDomains: readList(row.allowedDomains),
      // An owner invite lets the address in as any invitation does.
      invited: Boolean(row.invited) || Boolean(row.ownerInvited),
      ownerInvited: Boolean(row.ownerInvited),
      hasAccount: Boolean(row.hasAccount),
      isOwner: Boolean(row.isOwner),
    }
  }

  /** Whether `userId` owns the install. */
  async isOwnerId(userId: string): Promise<boolean> {
    const o = this.t.instanceOwners
    const rows: { userId: string }[] = await this.db
      .select({ userId: o.userId })
      .from(o)
      .where(eq(o.userId, userId))
      .limit(1)
    return rows.length > 0
  }

  /**
   * Makes the oldest account the owner while nobody owns the install; the
   * account that became owner, or null when one exists already. Not once the
   * first-run setup is stamped: an install that had an owner and lost every
   * one is recovered by naming an owner in its configuration, never by
   * handing it to whoever is oldest now.
   */
  async claimOwner(now: Date = new Date()): Promise<string | null> {
    const o = this.t.instanceOwners
    const first = aliasedTable(this.t.user, 'inst_first')
    const s = aliasedTable(this.t.instanceSettings, 'inst_setup')
    const setUp = sql`exists (select 1 from ${aliasedFrom(s)} where ${s.setupAt} is not null)`
    const rows: { userId: string }[] = await this.db
      .insert(o)
      .select(
        this.db
          .select({
            userId: first.id,
            createdAt: sql`cast(${now.toISOString()} as ${this.stampType()})`.as('created_at'),
          })
          .from(first)
          .where(and(sql`not ${this.anyOwner()}`, sql`not ${setUp}`))
          .orderBy(first.createdAt, first.id)
          .limit(1),
      )
      .onConflictDoNothing()
      .returning({ userId: o.userId })
    return rows[0]?.userId ?? null
  }

  /**
   * Makes the account `userId` an owner when its address is one of `emails`
   * (lowercase) and proven its own; whether it became one now.
   */
  async grantOwnerByEmail(
    userId: string,
    emails: string[],
    now: Date = new Date(),
  ): Promise<boolean> {
    if (emails.length === 0) return false
    const o = this.t.instanceOwners
    const u = this.t.user
    const rows: { userId: string }[] = await this.db
      .insert(o)
      .select(
        this.db
          .select({
            userId: u.id,
            createdAt: sql`cast(${now.toISOString()} as ${this.stampType()})`.as('created_at'),
          })
          .from(u)
          .where(
            and(
              eq(u.id, userId),
              u.emailVerified,
              sql`lower(${u.email}) in ${idList(this.dialect, emails)}`,
            ),
          ),
      )
      // Only a new grant counts, so it is recorded once.
      .onConflictDoNothing()
      .returning({ userId: o.userId })
    return rows.length > 0
  }

  /** The General tab, with how many owners there are; null to anyone who is not an owner. */
  async getSettings(userId: string): Promise<(InstanceSettingsRow & { owners: number }) | null> {
    const s = this.t.instanceSettings
    const o = aliasedTable(this.t.instanceOwners, 'inst_count')
    const rows = await this.db
      .select({
        ...this.settingsFields(),
        owners: fieldOf(sql<number>`(select count(*) from ${aliasedFrom(o)})`.mapWith(Number)),
      })
      .from(s)
      .where(and(eq(s.id, ROW), this.isOwner(userId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return { ...this.toSettings(row), owners: Number(row.owners) }
  }

  /**
   * Saves the fields `patch` names; the row after it, or null to anyone who is
   * not an owner — and to an owner requiring a second step of everyone while
   * having none: they would be shut out of turning it off again.
   */
  async updateSettings(
    userId: string,
    patch: InstanceSettingsPatch,
    now: Date = new Date(),
  ): Promise<InstanceSettingsRow | null> {
    const s = this.t.instanceSettings
    const stamp = now.toISOString()
    const set: Record<string, unknown> = { updatedAt: stamp, updatedBy: userId }
    if (patch.signups !== undefined) set.signups = patch.signups
    if (patch.allowedDomains !== undefined) {
      set.allowedDomains = JSON.stringify(patch.allowedDomains)
    }
    if (patch.orgCreation !== undefined) set.orgCreation = patch.orgCreation
    if (patch.requireSecondStep !== undefined) set.requireSecondStep = patch.requireSecondStep
    if (patch.disabledFeatures !== undefined) {
      set.disabledFeatures = JSON.stringify(patch.disabledFeatures)
    }
    if (patch.auditLog !== undefined) set.auditLog = patch.auditLog
    if (patch.registryUrl !== undefined) set.registryUrl = patch.registryUrl
    if (patch.cloudflareObservability !== undefined) {
      set.cloudflareObservability =
        patch.cloudflareObservability === null
          ? null
          : JSON.stringify(patch.cloudflareObservability)
    }
    if (patch.nodeLimit !== undefined) set.nodeLimit = patch.nodeLimit
    if (patch.setupDone) set.setupAt = sql`coalesce(${s.setupAt}, ${stamp})`
    const rows = await this.db
      .update(s)
      .set(set)
      .where(
        and(
          eq(s.id, ROW),
          this.isOwner(userId),
          patch.requireSecondStep === true ? this.withSecondStep(userId) : undefined,
        ),
      )
      .returning(this.settingsFields())
    return rows[0] ? this.toSettings(rows[0]) : null
  }

  /**
   * The Owners tab in one statement: owners oldest account first, then the
   * open invites newest first; null to anyone who is not an owner.
   */
  async listOwners(userId: string, now: Date = new Date()): Promise<InstanceOwnersRows | null> {
    const s = this.t.instanceSettings
    const u = aliasedTable(this.t.user, 'inst_owner')
    const o = aliasedTable(this.t.instanceOwners, 'inst_owner_row')
    const inv = aliasedTable(this.t.instanceOwnerInvites, 'inst_owner_list')
    const owners = jsonArrayOf(
      this.dialect,
      { id: u.id, name: u.name, email: u.email, image: u.image },
      sql`${u.createdAt}, ${u.id}`,
    )
    const invites = jsonArrayOf(
      this.dialect,
      {
        email: inv.email,
        createdAt: isoText(this.dialect, inv.createdAt),
        expiresAt: isoText(this.dialect, inv.expiresAt),
      },
      sql`${inv.createdAt} desc, ${inv.email}`,
    )
    const rows: { owners: unknown; invites: unknown }[] = await this.db
      .select({
        owners: sql`(select ${owners} from ${aliasedFrom(u)} inner join ${aliasedFrom(o)} on ${o.userId} = ${u.id})`,
        invites: sql`(select ${invites} from ${aliasedFrom(inv)} where ${inv.expiresAt} > ${now.toISOString()})`,
      })
      .from(s)
      .where(and(eq(s.id, ROW), this.isOwner(userId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      owners: readJsonArray<InstanceOwnerRow>(row.owners),
      invites: readJsonArray<InstanceOwnerInviteRow>(row.invites),
    }
  }

  /**
   * Makes the account with `email` an owner, or, when no account has proven
   * that address its own, invites the address: its first such sign-in makes
   * it an owner. Re-inviting renews the invite. Null when the requester is
   * not an owner.
   */
  async addOwner(
    userId: string,
    email: string,
    ttlMs: number,
    now: Date = new Date(),
  ): Promise<{ owner: InstanceOwnerRow } | { invite: InstanceOwnerInviteRow } | null> {
    const u = this.t.user
    const o = this.t.instanceOwners
    const inv = this.t.instanceOwnerInvites
    const address = email.trim().toLowerCase()
    const verified = aliasedTable(u, 'inst_verified')
    const hasVerified = sql`exists (select 1 from ${aliasedFrom(verified)} where lower(${verified.email}) = ${address} and ${verified.emailVerified})`
    const createdAt = now.toISOString()
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString()
    const me = aliasedTable(o, 'inst_inviter')
    const shown = aliasedTable(u, 'inst_shown')
    const shownOwner = aliasedTable(o, 'inst_shown_row')
    const [, invites, owners] = await atomicallyReturning<
      InstanceOwnerRow | InstanceOwnerInviteRow | { userId: string }
    >(this.db, (tx) => [
      tx
        .insert(o)
        .select(
          tx
            .select({
              userId: u.id,
              createdAt: sql`cast(${createdAt} as ${this.stampType()})`.as('created_at'),
            })
            .from(u)
            .where(and(sql`lower(${u.email}) = ${address}`, u.emailVerified, this.isOwner(userId))),
        )
        .onConflictDoNothing()
        .returning({ userId: o.userId }),
      // Only for an address no account has proven: one row per address, renewed.
      tx
        .insert(inv)
        .select(
          tx
            .select({
              email: sql`cast(${address} as text)`.as('email'),
              invitedBy: me.userId,
              createdAt: sql`cast(${createdAt} as ${this.stampType()})`.as('created_at'),
              expiresAt: sql`cast(${expiresAt} as ${this.stampType()})`.as('expires_at'),
            })
            .from(me)
            .where(and(eq(me.userId, userId), sql`not ${hasVerified}`)),
        )
        .onConflictDoUpdate({
          target: inv.email,
          set: { invitedBy: userId, createdAt, expiresAt },
        })
        .returning({ email: inv.email, createdAt: inv.createdAt, expiresAt: inv.expiresAt }),
      // The owner as the tab lists them, whether just made one or one already.
      tx
        .select({ id: shown.id, name: shown.name, email: shown.email, image: shown.image })
        .from(shown)
        .innerJoin(shownOwner, eq(shownOwner.userId, shown.id))
        .where(and(sql`lower(${shown.email}) = ${address}`, this.isOwner(userId)))
        .limit(1),
    ])
    const owner = owners?.[0] as InstanceOwnerRow | undefined
    if (owner) return { owner }
    const invite = invites?.[0] as InstanceOwnerInviteRow | undefined
    return invite ? { invite } : null
  }

  /** Withdraws the invite for `email`; false when the requester is not an owner or there was none. */
  async removeOwnerInvite(userId: string, email: string): Promise<boolean> {
    const inv = this.t.instanceOwnerInvites
    const rows: { email: string }[] = await this.db
      .delete(inv)
      .where(and(eq(inv.email, email.trim().toLowerCase()), this.isOwner(userId)))
      .returning({ email: inv.email })
    return rows.length > 0
  }

  /**
   * Makes `userId` an owner when an open invite waits for the address its
   * account has proven its own, and removes the invite; whether it became one.
   */
  async acceptOwnerInvite(userId: string, now: Date = new Date()): Promise<boolean> {
    const u = this.t.user
    const o = this.t.instanceOwners
    const inv = this.t.instanceOwnerInvites
    const me = aliasedTable(u, 'inst_accept')
    const myAddress = sql`(select lower(${me.email}) from ${aliasedFrom(me)} where ${me.id} = ${userId} and ${me.emailVerified})`
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- either dialect's transaction
    const statements = (tx: any) => [
      tx
        .insert(o)
        .select(
          tx
            .select({
              userId: u.id,
              createdAt: sql`cast(${now.toISOString()} as ${this.stampType()})`.as('created_at'),
            })
            .from(u)
            .where(
              and(
                eq(u.id, userId),
                u.emailVerified,
                this.ownerInvited(sql`lower(${u.email})`, now),
              ),
            ),
        )
        .onConflictDoNothing()
        .returning({ userId: o.userId }),
      // Used once: gone whether or not this sign-in was the one that used it.
      tx
        .delete(inv)
        .where(sql`${inv.email} = ${myAddress} and ${this.ownerInvited(myAddress, now)}`)
        .returning({ email: inv.email }),
    ]
    if (this.dialect === 'pg') {
      // Postgres reads each statement afresh: the invite row is locked first,
      // so a withdraw lands wholly before (no grant) or after (already used).
      // SQLite and D1 run the batch alone.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the pg transaction
      return this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select 1 from ${inv} where ${inv.email} = ${myAddress} for update`)
        const [grant, remove] = statements(tx)
        const granted = await grant
        await remove
        return granted.length > 0
      })
    }
    const [granted] = await atomicallyReturning<{ userId: string }>(this.db, statements)
    return (granted?.length ?? 0) > 0
  }

  /**
   * Takes ownership from `targetId`, never from the last owner; their name,
   * or null when nothing changed. The settings row is written first so two
   * owners removing each other at once queue behind it on Postgres and one of
   * them stays.
   */
  async removeOwner(
    userId: string,
    targetId: string,
    now: Date = new Date(),
  ): Promise<{ name: string } | null> {
    const s = this.t.instanceSettings
    const o = this.t.instanceOwners
    const u = this.t.user
    const other = aliasedTable(o, 'inst_other')
    const removable = and(
      this.isOwner(userId),
      sql`exists (select 1 from ${aliasedFrom(other)} where ${other.userId} <> ${targetId})`,
    )
    const target = aliasedTable(o, 'inst_target')
    const [, named, removed] = await atomicallyReturning<{
      id?: string
      name?: string
      userId?: string
    }>(this.db, (tx) => [
      tx
        .update(s)
        .set({ updatedAt: now.toISOString(), updatedBy: userId })
        .where(and(eq(s.id, ROW), this.isOwner(userId)))
        .returning({ id: s.id }),
      // Read before the delete, in the same unit: the name the log records.
      tx
        .select({ name: u.name })
        .from(u)
        .innerJoin(target, eq(target.userId, u.id))
        .where(and(eq(u.id, targetId), removable))
        .limit(1),
      tx
        .delete(o)
        .where(and(eq(o.userId, targetId), removable))
        .returning({ userId: o.userId }),
    ])
    return removed?.[0] && named?.[0]?.name !== undefined ? { name: named[0].name } : null
  }

  /** Whether `userId` is the install's only owner: what blocks deleting that account. */
  async isOnlyOwner(userId: string): Promise<boolean> {
    const o = this.t.instanceOwners
    const other = aliasedTable(o, 'inst_other')
    const rows: { userId: string }[] = await this.db
      .select({ userId: o.userId })
      .from(o)
      .where(
        and(
          eq(o.userId, userId),
          sql`not exists (select 1 from ${aliasedFrom(other)} where ${other.userId} <> ${userId})`,
        ),
      )
      .limit(1)
    return rows.length > 0
  }

  /**
   * Whether `userId` owns the install (`byId`), and whether `email` is an
   * owner's address or has an open owner invite (`byEmail`): what sign-in
   * needs under a domain list, in one statement.
   */
  async ownerStanding(
    userId: string,
    email: string,
    now: Date = new Date(),
  ): Promise<{ byId: boolean; byEmail: boolean }> {
    const s = this.t.instanceSettings
    const o = aliasedTable(this.t.instanceOwners, 'inst_standing')
    const address = email.trim().toLowerCase()
    const rows: { byId: unknown; byEmail: unknown }[] = await this.db
      .select({
        byId: sql<boolean>`exists (select 1 from ${aliasedFrom(o)} where ${o.userId} = ${userId})`,
        byEmail: sql<boolean>`(${this.ownerAt(address)} or ${this.ownerInvited(address, now)})`,
      })
      .from(s)
      .where(eq(s.id, ROW))
      .limit(1)
    const row = rows[0]
    return { byId: Boolean(row?.byId), byEmail: Boolean(row?.byEmail) }
  }

  /**
   * Whether a failure in an organization with no channel of its own reaches
   * nobody but the Inbox: something is deployed, and no switched-on instance
   * channel gets failed runs. False to anyone who is not an owner.
   */
  async failuresUnheard(userId: string): Promise<boolean> {
    const s = this.t.instanceSettings
    const d = aliasedTable(this.t.deployments, 'inst_live')
    const r = aliasedTable(this.t.instanceNotificationRules, 'inst_rule')
    const c = aliasedTable(this.t.instanceNotificationChannels, 'inst_channel')
    const rows: { id: string }[] = await this.db
      .select({ id: s.id })
      .from(s)
      .where(
        and(
          eq(s.id, ROW),
          this.isOwner(userId),
          sql`exists (select 1 from ${aliasedFrom(d)} where ${d.status} = 'success' and ${d.takenDownAt} is null)`,
          sql`not exists (select 1 from ${aliasedFrom(r)} inner join ${aliasedFrom(c)} on ${c.id} = ${r.channelId} and ${c.enabled} where ${r.kind} = 'run.failed')`,
        ),
      )
    return rows.length > 0
  }

  /**
   * An instance owner's change (or a new owner), one row per organization on
   * the install, in one statement: an owner's change reaches every tenant. The
   * name the rows give them; null when there is no organization yet.
   */
  async insertAuditEvents(entry: PersonAuditInsert): Promise<string | null> {
    const o = this.t.organization
    const u = this.t.user
    const e = this.t.auditEvents
    const rows: { actorName: string }[] = await this.db
      .insert(e)
      .select(
        this.db
          .select({
            id: sql<string>`${entry.idPrefix} || '_' || ${o.id}`.as('id'),
            organizationId: o.id,
            projectId: sql<null>`null`.as('project_id'),
            workspaceId: sql<null>`null`.as('workspace_id'),
            level: sql<string>`'organization'`.as('level'),
            kind: sql<string>`${entry.kind ?? 'auth'}`.as('kind'),
            event: sql<string>`${entry.event}`.as('event'),
            actorType: sql<string>`'user'`.as('actor_type'),
            actorId: sql<string>`${entry.userId}`.as('actor_id'),
            // As every row's: names are theirs to choose, so a bounded copy.
            actorName: sql<string>`substr(${u.name}, 1, ${sql.raw(String(ACTOR_NAME_MAX))})`.as(
              'actor_name',
            ),
            actorEmail: sql<null>`null`.as('actor_email'),
            action: sql<string>`${entry.action}`.as('action'),
            target: entry.target === undefined ? o.name : sql<string>`${entry.target}`.as('target'),
            detail: sql<string>`${entry.detail}`.as('detail'),
            meta: sql<string>`${entry.meta ?? '{}'}`.as('meta'),
            ip: sql<string | null>`${entry.ip}`.as('ip'),
            createdAt: sql<string>`${entry.createdAt}`.as('created_at'),
          })
          .from(o)
          .innerJoin(u, eq(u.id, entry.userId)),
      )
      .returning({ actorName: e.actorName })
    return rows[0]?.actorName ?? null
  }
}
