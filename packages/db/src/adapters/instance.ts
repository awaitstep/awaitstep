import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type {
  InstanceOwnerInviteRow,
  InstanceOwnerRow,
  InstanceOwnersRows,
  InstanceRulesRow,
  InstanceSettingsPatch,
  InstanceSettingsRow,
  SignUpFactsRow,
} from '../types.js'
import { atomicallyReturning } from './atomic.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  isoText,
  jsonArrayOf,
  readJsonArray,
  type Dialect,
} from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface InstanceTables {
  instanceSettings: AnyTable
  instanceOwnerInvites: AnyTable
  user: AnyTable
  invitation: AnyTable
  passkey: AnyTable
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

/**
 * Instance settings of a self-hosted install: the one settings row and who
 * owns the install. Every owner-only read and write checks the requester in
 * its own `WHERE`, so a statement answers nothing to anyone else.
 */
export class InstanceAdapter {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: InstanceTables,
    private dialect: Dialect,
  ) {}

  private isOwner(userId: SQL | string): SQL {
    const o = aliasedTable(this.t.user, 'inst_me')
    return sql`exists (select 1 from ${aliasedFrom(o)} where ${o.id} = ${userId} and ${o.instanceOwner})`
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

  private anyOwner(): SQL<boolean> {
    const o = aliasedTable(this.t.user, 'inst_any')
    return sql<boolean>`exists (select 1 from ${aliasedFrom(o)} where ${o.instanceOwner})`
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
  async signUpFacts(email: string, now: Date): Promise<SignUpFactsRow | null> {
    const s = this.t.instanceSettings
    const i = aliasedTable(this.t.invitation, 'inst_inv')
    const invited = sql<boolean>`exists (select 1 from ${aliasedFrom(i)} where lower(${i.email}) = ${email.toLowerCase()} and ${i.status} = 'pending' and ${i.expiresAt} > ${now.toISOString()})`
    const ownerInvited = this.ownerInvited(email.toLowerCase(), now)
    const u = aliasedTable(this.t.user, 'inst_acct')
    const hasAccount = sql<boolean>`exists (select 1 from ${aliasedFrom(u)} where lower(${u.email}) = ${email.toLowerCase()})`
    const o = aliasedTable(this.t.user, 'inst_acct_owner')
    const isOwner = sql<boolean>`exists (select 1 from ${aliasedFrom(o)} where lower(${o.email}) = ${email.toLowerCase()} and ${o.instanceOwner})`
    const rows = await this.db
      .select({
        signups: s.signups,
        allowedDomains: s.allowedDomains,
        invited: fieldOf(invited),
        ownerInvited: fieldOf(ownerInvited),
        hasAccount: fieldOf(hasAccount),
        isOwner: fieldOf(isOwner),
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

  /**
   * Makes the oldest account the owner while nobody owns the install; the
   * account that became owner, or null when one exists already. Not once the
   * first-run setup is stamped: an install that had an owner and lost every
   * one is recovered by naming an owner in its configuration, never by
   * handing it to whoever is oldest now.
   */
  async claimOwner(): Promise<string | null> {
    const u = this.t.user
    const first = aliasedTable(this.t.user, 'inst_first')
    const oldest = sql`(select ${first.id} from ${aliasedFrom(first)} order by ${first.createdAt}, ${first.id} limit 1)`
    const s = aliasedTable(this.t.instanceSettings, 'inst_setup')
    const setUp = sql`exists (select 1 from ${aliasedFrom(s)} where ${s.setupAt} is not null)`
    const rows: { id: string }[] = await this.db
      .update(u)
      .set({ instanceOwner: true })
      .where(and(eq(u.id, oldest), sql`not ${this.anyOwner()}`, sql`not ${setUp}`))
      .returning({ id: u.id })
    return rows[0]?.id ?? null
  }

  /**
   * Makes the account `userId` an owner when its address is one of `emails`
   * (lowercase) and proven its own; whether it is one now.
   */
  async grantOwnerByEmail(userId: string, emails: string[]): Promise<boolean> {
    if (emails.length === 0) return false
    const u = this.t.user
    const rows: { id: string }[] = await this.db
      .update(u)
      .set({ instanceOwner: true })
      .where(
        and(
          eq(u.id, userId),
          u.emailVerified,
          // Only a new grant counts, so it is recorded once.
          sql`not ${u.instanceOwner}`,
          sql`lower(${u.email}) in ${idList(this.dialect, emails)}`,
        ),
      )
      .returning({ id: u.id })
    return rows.length > 0
  }

  /** The General tab, with how many owners there are; null to anyone who is not an owner. */
  async getSettings(userId: string): Promise<(InstanceSettingsRow & { owners: number }) | null> {
    const s = this.t.instanceSettings
    const o = aliasedTable(this.t.user, 'inst_count')
    const rows = await this.db
      .select({
        ...this.settingsFields(),
        owners: fieldOf(
          sql<number>`(select count(*) from ${aliasedFrom(o)} where ${o.instanceOwner})`.mapWith(
            Number,
          ),
        ),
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
    now: Date,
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
  async listOwners(userId: string, now: Date): Promise<InstanceOwnersRows | null> {
    const s = this.t.instanceSettings
    const u = aliasedTable(this.t.user, 'inst_owner')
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
        owners: sql`(select ${owners} from ${aliasedFrom(u)} where ${u.instanceOwner})`,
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
    now: Date,
    ttlMs: number,
  ): Promise<{ owner: InstanceOwnerRow } | { invite: InstanceOwnerInviteRow } | null> {
    const u = this.t.user
    const inv = this.t.instanceOwnerInvites
    const address = email.trim().toLowerCase()
    const verified = aliasedTable(u, 'inst_verified')
    const hasVerified = sql`exists (select 1 from ${aliasedFrom(verified)} where lower(${verified.email}) = ${address} and ${verified.emailVerified})`
    const createdAt = now.toISOString()
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString()
    const me = aliasedTable(u, 'inst_inviter')
    const [owners, invites] = await atomicallyReturning<InstanceOwnerRow | InstanceOwnerInviteRow>(
      this.db,
      (tx) => [
        tx
          .update(u)
          .set({ instanceOwner: true })
          .where(and(sql`lower(${u.email}) = ${address}`, u.emailVerified, this.isOwner(userId)))
          .returning({ id: u.id, name: u.name, email: u.email, image: u.image }),
        // Only for an address no account has proven: one row per address, renewed.
        tx
          .insert(inv)
          .select(
            tx
              .select({
                email: sql`cast(${address} as text)`.as('email'),
                invitedBy: me.id,
                createdAt: sql`cast(${createdAt} as ${this.stampType()})`.as('created_at'),
                expiresAt: sql`cast(${expiresAt} as ${this.stampType()})`.as('expires_at'),
              })
              .from(me)
              .where(and(eq(me.id, userId), me.instanceOwner, sql`not ${hasVerified}`)),
          )
          .onConflictDoUpdate({
            target: inv.email,
            set: { invitedBy: userId, createdAt, expiresAt },
          })
          .returning({ email: inv.email, createdAt: inv.createdAt, expiresAt: inv.expiresAt }),
      ],
    )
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
  async acceptOwnerInvite(userId: string, now: Date): Promise<boolean> {
    const u = this.t.user
    const inv = this.t.instanceOwnerInvites
    const me = aliasedTable(u, 'inst_accept')
    const myAddress = sql`(select lower(${me.email}) from ${aliasedFrom(me)} where ${me.id} = ${userId} and ${me.emailVerified})`
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- either dialect's transaction
    const statements = (tx: any) => [
      tx
        .update(u)
        .set({ instanceOwner: true })
        .where(
          and(eq(u.id, userId), u.emailVerified, this.ownerInvited(sql`lower(${u.email})`, now)),
        )
        .returning({ id: u.id }),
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
        const [update, remove] = statements(tx)
        const granted = await update
        await remove
        return granted.length > 0
      })
    }
    const [granted] = await atomicallyReturning<{ id: string }>(this.db, statements)
    return (granted?.length ?? 0) > 0
  }

  /**
   * Takes ownership from `targetId`, never from the last owner; their name,
   * or null when nothing changed. The settings row is written first so two owners removing
   * each other at once queue behind it on Postgres and one of them stays.
   */
  async removeOwner(userId: string, targetId: string, now: Date): Promise<{ name: string } | null> {
    const s = this.t.instanceSettings
    const [, removed] = await atomicallyReturning<{ id: string; name: string }>(this.db, (tx) => {
      const u = this.t.user
      const other = aliasedTable(u, 'inst_other')
      return [
        tx
          .update(s)
          .set({ updatedAt: now.toISOString(), updatedBy: userId })
          .where(and(eq(s.id, ROW), this.isOwner(userId)))
          .returning({ id: s.id }),
        tx
          .update(u)
          .set({ instanceOwner: false })
          .where(
            and(
              eq(u.id, targetId),
              u.instanceOwner,
              this.isOwner(userId),
              sql`exists (select 1 from ${aliasedFrom(other)} where ${other.instanceOwner} and ${other.id} <> ${targetId})`,
            ),
          )
          .returning({ id: u.id, name: u.name }),
      ]
    })
    return removed?.[0] ? { name: removed[0].name } : null
  }

  /** Whether `userId` is the install's only owner: what blocks deleting that account. */
  async isOnlyOwner(userId: string): Promise<boolean> {
    const u = this.t.user
    const other = aliasedTable(u, 'inst_other')
    const rows: { id: string }[] = await this.db
      .select({ id: u.id })
      .from(u)
      .where(
        and(
          eq(u.id, userId),
          u.instanceOwner,
          sql`not exists (select 1 from ${aliasedFrom(other)} where ${other.instanceOwner} and ${other.id} <> ${userId})`,
        ),
      )
      .limit(1)
    return rows.length > 0
  }

  /** Whether the account with `email` is an owner, or an open owner invite waits for the address. */
  async isOwnerEmail(email: string, now: Date): Promise<boolean> {
    const s = this.t.instanceSettings
    const u = aliasedTable(this.t.user, 'inst_owner_email')
    const address = email.trim().toLowerCase()
    const rows: { id: string }[] = await this.db
      .select({ id: s.id })
      .from(s)
      .where(
        and(
          eq(s.id, ROW),
          sql`(exists (select 1 from ${aliasedFrom(u)} where lower(${u.email}) = ${address} and ${u.instanceOwner}) or ${this.ownerInvited(address, now)})`,
        ),
      )
      .limit(1)
    return rows.length > 0
  }

  /** Whether the person has a passkey or an authenticator app. */
  async hasSecondStep(userId: string): Promise<boolean> {
    const u = this.t.user
    const passkey = this.t.passkey
    const rows: { id: string }[] = await this.db
      .select({ id: u.id })
      .from(u)
      .where(
        and(
          eq(u.id, userId),
          sql`(${u.twoFactorEnabled} or exists (select 1 from ${passkey} where ${passkey.userId} = ${u.id}))`,
        ),
      )
      .limit(1)
    return rows.length > 0
  }
}
