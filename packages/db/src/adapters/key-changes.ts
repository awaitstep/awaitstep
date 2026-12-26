import { aliasedTable, and, eq, gt, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import type { ApiKeyTarget, HeldApiKey, KeyEdit, KeyReplacement } from '../types.js'
import { atomicallyReturning } from './atomic.js'
import { aliasedFrom, fieldOf } from './json-array.js'
import { KeyFields, type ApiKeyTables } from './key-fields.js'
import { updatedKey } from './key-home.js'
import { expiringKeyGroups } from './notifications.js'
import type { RoleFields } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * Changes to a key that stays: its expiry and grid (`edit`), or its secret
 * (`replaceSecret`). Both take the key as `held` read it and write only while
 * it still reads so, from its home, while whoever it acts for can open every
 * place it still reaches, and while each of those is in the key's organization. Agent apps hold no secret and are never found.
 */
export class KeyChangesAdapter {
  private table: AnyTable
  private keys: KeyFields
  /** The key's own columns, named with their table: the conditions below hold subqueries with an `id` of their own. */
  private self: AnyTable

  constructor(
    private db: AnyTable,
    private t: ApiKeyTables & { notifications: AnyTable },
    private roles?: RoleFields,
  ) {
    this.table = t.apiKeys
    this.keys = new KeyFields(t)
    this.self = updatedKey(t.apiKeys)
  }

  /** A live key that lives at `target`, or null; `opens` says whether `actsFor` (its creator when left out) opens every place it reaches. */
  async held(id: string, target: ApiKeyTarget, actsFor?: string): Promise<HeldApiKey | null> {
    const k = this.table
    const rows = await this.db
      .select({
        id: k.id,
        organizationId: k.organizationId,
        level: k.level,
        name: k.name,
        keyHash: k.keyHash,
        keyPrefix: k.keyPrefix,
        keySuffix: k.keySuffix,
        permissions: k.permissions,
        expiresAt: k.expiresAt,
        createdBy: k.createdBy,
        createdByName: this.creatorName(),
        strayed: fieldOf(
          sql<number>`case when ${this.staysHome()} then 0 else 1 end`.mapWith(Number),
        ),
        opens: fieldOf(
          sql<number>`case when ${this.opens(actsFor ?? this.self.createdBy)} then 1 else 0 end`.mapWith(
            Number,
          ),
        ),
      })
      .from(k)
      .where(and(eq(k.id, id), eq(k.source, 'key'), isNull(k.revokedAt), this.homedAt(target)))
      .limit(1)
    const row = rows[0]
    return row ? { ...row, opens: row.opens === 1, strayed: row.strayed === 1 } : null
  }

  /** Changes the grid and expiry, the secret staying the same. False when the key changed since it was read. */
  async edit(held: HeldApiKey, target: ApiKeyTarget, edit: KeyEdit): Promise<boolean> {
    const k = this.table
    const written = aliasedTable(k, 'ekw')
    const [rows] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx
        .update(k)
        .set(edit)
        .where(this.unchanged(held, target, held.createdBy))
        .returning({ id: k.id }),
      // Moved expiry: it is warned about afresh as it nears.
      ...(edit.expiresAt === held.expiresAt
        ? []
        : [
            this.dropWarnings(
              tx,
              held,
              sql`exists (select 1 from ${aliasedFrom(written)} where ${and(eq(written.id, held.id), eq(written.permissions, edit.permissions), sameOrNull(written.expiresAt, edit.expiresAt))})`,
            ),
          ]),
    ])
    return (rows?.length ?? 0) > 0
  }

  /**
   * Gives the key a new secret, held by `createdBy` from now on: the key acts
   * with their access. The old secret stops with this write, and so do keys it
   * once minted. False when the key changed since it was read.
   */
  async replaceSecret(
    held: HeldApiKey,
    target: ApiKeyTarget,
    next: KeyReplacement,
  ): Promise<boolean> {
    const k = this.table
    const written = aliasedTable(k, 'rkw')
    const landed = sql`exists (select 1 from ${aliasedFrom(written)} where ${and(eq(written.id, held.id), eq(written.keyHash, next.keyHash))})`
    const [rows] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx
        .update(k)
        .set({ ...next, parentKeyId: null, lastUsedAt: null })
        .where(this.unchanged(held, target, next.createdBy))
        .returning({ id: k.id }),
      tx
        .update(k)
        .set({ revokedAt: new Date().toISOString() })
        .where(and(eq(k.parentKeyId, held.id), isNull(k.revokedAt), landed))
        .returning({ id: k.id }),
      this.dropWarnings(tx, held, landed),
    ])
    return (rows?.length ?? 0) > 0
  }

  private unchanged(held: HeldApiKey, target: ApiKeyTarget, actsFor: string): SQL {
    const k = this.table
    return and(
      eq(k.id, held.id),
      eq(k.source, 'key'),
      isNull(k.revokedAt),
      eq(k.keyHash, held.keyHash),
      eq(k.permissions, held.permissions),
      sameInstant(k.expiresAt, held.expiresAt),
      eq(k.createdBy, held.createdBy),
      this.homedAt(target),
      this.opens(actsFor),
      this.staysHome(),
    )!
  }

  private homedAt(target: ApiKeyTarget): SQL {
    if (target.level === 'organization') {
      return and(
        eq(this.self.organizationId, target.organizationId),
        this.keys.homedAtOrganization(this.self),
      )!
    }
    return target.level === 'project'
      ? this.keys.homedAtProject(this.self, target.projectId)
      : this.keys.homedAtWorkspace(this.self, target.workspaceId)
  }

  /** Whether `who` is in the key's organization and opens every place it still reaches. */
  private opens(who: SQL | string): SQL {
    if (!this.roles) return sql`1 = 1`
    const kp = aliasedTable(this.t.apiKeyProjects, 'kop')
    const kw = aliasedTable(this.t.apiKeyWorkspaces, 'kow')
    const p = aliasedTable(this.t.projects, 'kopp')
    const w = aliasedTable(this.t.workspaces, 'koww')
    const wp = aliasedTable(this.t.projects, 'kowp')
    const id = this.self.id
    return and(
      sql`${this.roles.orgRoleOf(who, this.self.organizationId)} is not null`,
      sql`not exists (select 1 from ${aliasedFrom(kp)} inner join ${aliasedFrom(p)} on ${p.id} = ${kp.projectId} where ${kp.keyId} = ${id} and ${kp.revokedAt} is null and not ${this.roles.projectVisible(who, { organizationId: p.organizationId, projectId: p.id })})`,
      sql`not exists (select 1 from ${aliasedFrom(kw)} inner join ${aliasedFrom(w)} on ${w.id} = ${kw.workspaceId} inner join ${aliasedFrom(wp)} on ${wp.id} = ${w.projectId} where ${kw.keyId} = ${id} and ${kw.revokedAt} is null and ${this.roles.workspaceRoleOf(who, { organizationId: wp.organizationId, projectId: wp.id, workspaceId: w.id })} is null)`,
    )!
  }

  /** Whether every place it still reaches is in its own organization: a project can move to another and stay reached. */
  private staysHome(): SQL {
    const kp = aliasedTable(this.t.apiKeyProjects, 'ksp')
    const kw = aliasedTable(this.t.apiKeyWorkspaces, 'ksw')
    const p = aliasedTable(this.t.projects, 'kspp')
    const w = aliasedTable(this.t.workspaces, 'ksww')
    const wp = aliasedTable(this.t.projects, 'kswp')
    const { id, organizationId } = this.self
    return and(
      sql`not exists (select 1 from ${aliasedFrom(kp)} inner join ${aliasedFrom(p)} on ${p.id} = ${kp.projectId} where ${kp.keyId} = ${id} and ${kp.revokedAt} is null and ${p.organizationId} <> ${organizationId})`,
      sql`not exists (select 1 from ${aliasedFrom(kw)} inner join ${aliasedFrom(w)} on ${w.id} = ${kw.workspaceId} inner join ${aliasedFrom(wp)} on ${wp.id} = ${w.projectId} where ${kw.keyId} = ${id} and ${kw.revokedAt} is null and ${wp.organizationId} <> ${organizationId})`,
    )!
  }

  private creatorName(): SQL<string | null> {
    const u = aliasedTable(this.t.user, 'kcu')
    return fieldOf(
      sql<
        string | null
      >`(select ${u.name} from ${aliasedFrom(u)} where ${u.id} = ${this.self.createdBy})`,
    )
  }

  /** Deletes the key's expiry warnings: one row a threshold is ever written while they stand. */
  private dropWarnings(tx: AnyTable, held: HeldApiKey, landed: SQL) {
    const n = this.t.notifications
    return tx
      .delete(n)
      .where(
        and(
          eq(n.organizationId, held.organizationId),
          inArray(n.groupKey, expiringKeyGroups(held.id)),
          landed,
        ),
      )
      .returning({ id: n.id })
  }
}

function sameOrNull(column: AnyTable, value: string | null): SQL {
  return value === null ? isNull(column) : eq(column, value)
}

/**
 * Whether the column still holds an instant read from it. Postgres keeps
 * microseconds and answers milliseconds, so there it is any instant in that one.
 */
function sameInstant(column: AnyTable, read: string | null): SQL {
  if (read === null) return isNull(column)
  const next = new Date(Date.parse(read) + 1).toISOString()
  return or(eq(column, read), and(gt(column, read), lt(column, next)))!
}
