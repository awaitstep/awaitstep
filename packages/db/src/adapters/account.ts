import {
  aliasedTable,
  and,
  asc,
  desc,
  eq,
  gt,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type {
  AccountExportRow,
  AccountProfileRow,
  AccountSessionRow,
  ConfirmStateRow,
  SecondStepRow,
  SignInLinksRow,
} from '../types.js'
import {
  aliasedFrom,
  fieldOf,
  isoText,
  jsonArrayOf,
  jsonBool,
  nestedJson,
  readJsonArray,
  type Dialect,
} from './json-array.js'
import { atomically, atomicallyReturning } from './atomic.js'
import { lockOrganizations } from './owner-lock.js'
import type { RoleFields, AccessTables } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface AccountTables extends AccessTables {
  account: AnyTable
  twoFactor: AnyTable
  passkey: AnyTable
}

/** The providers a person links; better-auth's `credential` and others never list. */
const PROVIDERS = sql.raw(`('github', 'google')`)

/**
 * "Your account" (B10): the person's own rows across every organization —
 * the Profile and Sessions pages, the delete guard and the export. Each
 * read is one statement with its lists built in SQL.
 */
export class AccountAdapter {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: AccountTables,
    private dialect: Dialect,
    private roles: RoleFields,
  ) {}

  /** Someone other than `userId` owns the organization `organizationId` names. */
  private anotherOwner(userId: SQL | string, organizationId: SQL | unknown): SQL {
    const other = aliasedTable(this.t.member, 'acc_other_owner')
    return sql`exists (select 1 from ${aliasedFrom(other)} where ${other.organizationId} = ${organizationId} and ${other.role} = 'owner' and ${other.userId} <> ${userId})`
  }

  private providerList(userId: SQL | unknown): SQL {
    const a = aliasedTable(this.t.account, 'acc_a')
    const list = jsonArrayOf(
      this.dialect,
      { id: a.id, providerId: a.providerId, connectedAt: isoText(this.dialect, a.createdAt) },
      sql`${a.providerId}`,
    )
    return sql`(select ${list} from ${aliasedFrom(a)} where ${a.userId} = ${userId} and ${a.providerId} in ${PROVIDERS})`
  }

  private passkeyList(userId: SQL | unknown): SQL {
    const p = aliasedTable(this.t.passkey, 'acc_p')
    const list = jsonArrayOf(
      this.dialect,
      { id: p.id, name: p.name, createdAt: isoText(this.dialect, p.createdAt) },
      sql`${p.createdAt}, ${p.id}`,
    )
    return sql`(select ${list} from ${aliasedFrom(p)} where ${p.userId} = ${userId})`
  }

  /** Your account › Profile: the person and their organizations; null for no such person. */
  async getProfile(userId: string): Promise<AccountProfileRow | null> {
    const u = aliasedTable(this.t.user, 'acc_u')
    const m = aliasedTable(this.t.member, 'acc_m')
    const o = aliasedTable(this.t.organization, 'acc_o')
    const orgs = jsonArrayOf(
      this.dialect,
      {
        id: o.id,
        slug: o.slug,
        name: o.name,
        logo: o.logo,
        role: m.role,
        projectCount: this.roles.visibleProjectCount(userId, o.id),
        onlyOwner: jsonBool(
          this.dialect,
          sql`${m.role} = 'owner' and not ${this.anotherOwner(userId, o.id)}`,
        ),
      },
      sql`${o.name}, ${o.id}`,
    )
    const rows = await this.db
      .select({
        id: u.id,
        name: u.name,
        email: u.email,
        image: u.image,
        emailVerified: u.emailVerified,
        orgs: fieldOf(
          sql`(select ${orgs} from ${aliasedFrom(m)} inner join ${aliasedFrom(o)} on ${o.id} = ${m.organizationId} where ${m.userId} = ${u.id})`,
        ),
      })
      .from(u)
      .where(eq(u.id, userId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      person: {
        id: row.id,
        name: row.name,
        email: row.email,
        image: row.image ?? null,
        emailVerified: Boolean(row.emailVerified),
      },
      orgs: readJsonArray(row.orgs),
    }
  }

  /** Your account › Sign-in methods: the address and the linked providers; null for no such person. */
  async getSignInLinks(userId: string): Promise<SignInLinksRow | null> {
    const u = aliasedTable(this.t.user, 'acc_u')
    const rows = await this.db
      .select({ email: u.email, providers: fieldOf(this.providerList(u.id)) })
      .from(u)
      .where(eq(u.id, userId))
      .limit(1)
    const row = rows[0]
    return row ? { email: row.email, providers: readJsonArray(row.providers) } : null
  }

  /** Your account's second step: the authenticator app and passkeys; null for no such person. */
  async getSecondStep(userId: string): Promise<SecondStepRow | null> {
    const u = aliasedTable(this.t.user, 'acc_u')
    const rows = await this.db
      .select({ authenticator: u.twoFactorEnabled, passkeys: fieldOf(this.passkeyList(u.id)) })
      .from(u)
      .where(eq(u.id, userId))
      .limit(1)
    const row = rows[0]
    return row
      ? { authenticator: Boolean(row.authenticator), passkeys: readJsonArray(row.passkeys) }
      : null
  }

  /** How many organizations `userId` owns: what the limit on creating them counts. */
  async countOwnedOrganizations(userId: string): Promise<number> {
    const m = this.t.member
    const rows: { owned: number }[] = await this.db
      .select({ owned: sql<number>`count(*)`.mapWith(Number) })
      .from(m)
      .where(and(eq(m.userId, userId), eq(m.role, 'owner')))
    return rows[0]?.owned ?? 0
  }

  /** The organizations `userId` is the only owner of, by name: what blocks deleting the account. */
  async soleOwnedOrgNames(userId: string): Promise<string[]> {
    const rows: { name: string }[] = await this.soleOwned(this.db, userId)
    return rows.map((r) => r.name)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private soleOwned(db: any, userId: string) {
    const m = aliasedTable(this.t.member, 'acc_m')
    const o = aliasedTable(this.t.organization, 'acc_o')
    return db
      .select({ name: o.name })
      .from(m)
      .innerJoin(o, eq(o.id, m.organizationId))
      .where(
        and(eq(m.userId, userId), eq(m.role, 'owner'), sql`not ${this.anotherOwner(userId, o.id)}`),
      )
      .orderBy(asc(o.name), asc(o.id))
  }

  /**
   * Gives up the person's ownership everywhere, as the last thing before their account is deleted: they
   * stay an admin until the delete takes the row. All of it or none: when they are the only owner of an
   * organization nothing changes, and its name is in the answer. The check is in the write, so of two
   * owners deleting their accounts at once one is refused.
   */
  async stepDownAsOwner(userId: string): Promise<string[]> {
    const m = this.t.member
    const o = this.t.organization
    const mine = aliasedTable(m, 'acc_mine')
    const alone = aliasedTable(m, 'acc_alone')
    const [, , left] = await atomicallyReturning<{ name: string }>(this.db, (tx) => [
      lockOrganizations(
        this.dialect,
        tx,
        o,
        sql`${o.id} in (select ${mine.organizationId} from ${aliasedFrom(mine)} where ${mine.userId} = ${userId})`,
      ),
      tx
        .update(m)
        .set({ role: 'admin' })
        .where(
          and(
            eq(m.userId, userId),
            eq(m.role, 'owner'),
            sql`not exists (select 1 from ${aliasedFrom(alone)} where ${alone.userId} = ${userId} and ${alone.role} = 'owner' and not ${this.anotherOwner(userId, alone.organizationId)})`,
          ),
        )
        .returning({ id: m.id }),
      this.soleOwned(tx, userId),
    ])
    return (left ?? []).map((r) => r.name)
  }

  /** The person's unexpired sessions, the current one first, then the most recently active. */
  async listSessions(userId: string, currentId: string, now: Date): Promise<AccountSessionRow[]> {
    const s = this.t.session
    const rows = await this.db
      .select({
        id: s.id,
        userAgent: s.userAgent,
        ipAddress: s.ipAddress,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        current: sql<number>`case when ${s.id} = ${currentId} then 1 else 0 end`,
      })
      .from(s)
      .where(and(eq(s.userId, userId), gt(s.expiresAt, now.toISOString())))
      .orderBy(sql`case when ${s.id} = ${currentId} then 0 else 1 end`, desc(s.updatedAt))
    return rows.map((r: Omit<AccountSessionRow, 'current'> & { current: number }) => ({
      ...r,
      current: Boolean(r.current),
    }))
  }

  /** Signs out one of the person's other sessions; false when there is none by that id. */
  async revokeSession(userId: string, sessionId: string, currentId: string): Promise<boolean> {
    const s = this.t.session
    const gone: { id: string }[] = await this.db
      .delete(s)
      .where(and(eq(s.id, sessionId), eq(s.userId, userId), ne(s.id, currentId)))
      .returning({ id: s.id })
    return gone.length > 0
  }

  /** Stamps the first-run screens done, once: a repeat answers the first stamp. */
  async completeOnboarding(userId: string, now: Date): Promise<string | null> {
    const u = this.t.user
    const rows: { onboardedAt: string | null }[] = await this.db
      .update(u)
      .set({ onboardedAt: sql`coalesce(${u.onboardedAt}, ${now.toISOString()})` })
      .where(eq(u.id, userId))
      .returning({ onboardedAt: u.onboardedAt })
    return rows[0]?.onboardedAt ?? null
  }

  /** Whether the session has a second step to confirm with, and when it last did; null for no such session. */
  async getConfirmState(sessionId: string, userId: string): Promise<ConfirmStateRow | null> {
    const s = this.t.session
    const u = this.t.user
    const tf = this.t.twoFactor
    const p = this.t.passkey
    const rows = await this.db
      .select({
        confirmedAt: isoText(this.dialect, s.confirmedAt),
        authenticator: u.twoFactorEnabled,
        passkey: sql<boolean>`exists (select 1 from ${p} where ${p.userId} = ${u.id})`,
        lockedUntil: isoText(this.dialect, tf.lockedUntil),
      })
      .from(s)
      .innerJoin(u, eq(u.id, s.userId))
      .leftJoin(tf, eq(tf.userId, u.id))
      .where(and(eq(s.id, sessionId), eq(s.userId, userId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      confirmedAt: row.confirmedAt ?? null,
      authenticator: Boolean(row.authenticator),
      passkey: Boolean(row.passkey),
      lockedUntil: row.lockedUntil ?? null,
    }
  }

  /** The session proved a second step at `now`; the person's wrong-code count starts over. */
  async markSessionConfirmed(sessionId: string, userId: string, now: Date): Promise<void> {
    const s = this.t.session
    const tf = this.t.twoFactor
    // One unit: a confirmed session never keeps the wrong-code count that led to it.
    await atomically(this.db, (tx) => [
      tx
        .update(s)
        .set({ confirmedAt: now.toISOString() })
        .where(and(eq(s.id, sessionId), eq(s.userId, userId))),
      tx
        .update(tf)
        .set({ failedVerificationCount: 0, lockedUntil: null })
        .where(eq(tf.userId, userId)),
    ])
  }

  /**
   * Takes one of the person's guesses before a code is checked, in one
   * statement, so guesses sent together can't all be checked ahead of the
   * lock. The `max`th in a row locks codes until `now + lockMs` (and is still
   * checked). Null: locked, or no authenticator to guess at. A right code
   * gives the guesses back (`markSessionConfirmed`).
   */
  async reserveConfirmGuess(
    userId: string,
    now: Date,
    max: number,
    lockMs: number,
  ): Promise<{ lockedUntil: string | null } | null> {
    const tf = this.t.twoFactor
    const next = sql`coalesce(${tf.failedVerificationCount}, 0) + 1`
    const until = new Date(now.getTime() + lockMs).toISOString()
    const rows: { lockedUntil: string | null }[] = await this.db
      .update(tf)
      .set({
        failedVerificationCount: sql`case when ${next} >= ${max} then 0 else ${next} end`,
        // A lock that has run out stays as it is: only one still ahead refuses.
        lockedUntil: sql`case when ${next} >= ${max} then ${until} else ${tf.lockedUntil} end`,
      })
      .where(
        and(
          eq(tf.userId, userId),
          or(isNull(tf.lockedUntil), lte(tf.lockedUntil, now.toISOString())),
        ),
      )
      .returning({ lockedUntil: isoText(this.dialect, tf.lockedUntil) })
    return rows[0] ?? null
  }

  /** Signs out every session of the person but the current one; how many went. */
  async revokeOtherSessions(userId: string, currentId: string): Promise<number> {
    const s = this.t.session
    const gone: { id: string }[] = await this.db
      .delete(s)
      .where(and(eq(s.userId, userId), ne(s.id, currentId)))
      .returning({ id: s.id })
    return gone.length
  }

  /** Download JSON's rows, the unexpired sessions with them, in one statement. */
  async exportAccount(
    userId: string,
    currentId: string,
    now: Date,
  ): Promise<AccountExportRow | null> {
    const u = aliasedTable(this.t.user, 'exp_u')
    const s = aliasedTable(this.t.session, 'exp_s')
    const sessions = jsonArrayOf(
      this.dialect,
      {
        id: s.id,
        userAgent: s.userAgent,
        ipAddress: s.ipAddress,
        createdAt: isoText(this.dialect, s.createdAt),
        updatedAt: isoText(this.dialect, s.updatedAt),
        current: jsonBool(this.dialect, sql`${s.id} = ${currentId}`),
      },
      sql`case when ${s.id} = ${currentId} then 0 else 1 end, ${s.updatedAt} desc`,
    )
    const m = aliasedTable(this.t.member, 'exp_m')
    const o = aliasedTable(this.t.organization, 'exp_o')
    const pm = aliasedTable(this.t.projectMembers, 'exp_pm')
    const p = aliasedTable(this.t.projects, 'exp_p')
    const wm = aliasedTable(this.t.workspaceMembers, 'exp_wm')
    const w = aliasedTable(this.t.workspaces, 'exp_w')
    const wp = aliasedTable(this.t.projects, 'exp_wp')
    const projects = jsonArrayOf(this.dialect, { name: p.name, role: pm.role }, sql`${p.name}`)
    const workspaces = jsonArrayOf(
      this.dialect,
      { project: wp.name, name: w.name, role: wm.role },
      sql`${wp.name}, ${w.name}`,
    )
    const memberships = jsonArrayOf(
      this.dialect,
      {
        organization: o.name,
        role: m.role,
        projects: nestedJson(
          this.dialect,
          sql`(select ${projects} from ${aliasedFrom(pm)} inner join ${aliasedFrom(p)} on ${p.id} = ${pm.projectId} where ${pm.userId} = ${u.id} and ${p.organizationId} = ${o.id})`,
        ),
        workspaces: nestedJson(
          this.dialect,
          sql`(select ${workspaces} from ${aliasedFrom(wm)} inner join ${aliasedFrom(w)} on ${w.id} = ${wm.workspaceId} inner join ${aliasedFrom(wp)} on ${wp.id} = ${w.projectId} where ${wm.userId} = ${u.id} and ${wp.organizationId} = ${o.id})`,
        ),
      },
      sql`${o.name}`,
    )
    const rows = await this.db
      .select({
        name: u.name,
        email: u.email,
        photo: fieldOf(
          sql<number>`case when ${u.image} is null or ${u.image} = '' then 0 else 1 end`,
        ),
        providers: fieldOf(this.providerList(u.id)),
        sessions: fieldOf(
          sql`(select ${sessions} from ${aliasedFrom(s)} where ${s.userId} = ${u.id} and ${s.expiresAt} > ${now.toISOString()})`,
        ),
        memberships: fieldOf(
          sql`(select ${memberships} from ${aliasedFrom(m)} inner join ${aliasedFrom(o)} on ${o.id} = ${m.organizationId} where ${m.userId} = ${u.id})`,
        ),
      })
      .from(u)
      .where(eq(u.id, userId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      name: row.name,
      email: row.email,
      photo: Boolean(row.photo),
      providers: readJsonArray(row.providers),
      sessions: readJsonArray(row.sessions),
      memberships: readJsonArray(row.memberships),
    }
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
