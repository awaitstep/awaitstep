import {
  eq,
  desc,
  and,
  or,
  lt,
  sql,
  aliasedTable,
  getTableName,
  isNull,
  isNotNull,
  notExists,
  type SQL,
} from 'drizzle-orm'
import type {
  LockRow,
  ProjectMoveOutcome,
  Project,
  ProjectRecordRow,
  ProjectLocks,
  ProjectListItem,
  ProjectOverview,
  Workspace,
  WorkspaceChip,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import { atomically } from './atomic.js'
import { aliasedFrom, readJsonArray, type Dialect } from './json-array.js'
import { OverviewFields, type OverviewTables } from './overview-fields.js'
import { holdingProjectRow } from './project-row.js'
import { stillDeployed, stillDeployedCount } from './still-deployed.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export class ProjectsAdapter {
  private fields: OverviewFields

  constructor(
    private db: AnyTable,
    private t: OverviewTables,
    private dialect: Dialect,
  ) {
    this.fields = new OverviewFields(t, dialect)
  }

  private get table(): AnyTable {
    return this.t.projects
  }

  /**
   * A project is never without a workspace: its Default one is written in
   * the same unit of work (`atomically`), so a failure leaves neither row.
   * Its creator becomes its admin in the same unit, unless they run the
   * organization and need no row.
   */
  async create(data: {
    id: string
    organizationId: string
    name: string
    slug: string
    description?: string
    defaultWorkspaceId: string
    createdBy?: string | null
  }): Promise<{ project: Project; workspace: Workspace }> {
    const now = new Date().toISOString()
    const project: Project = {
      id: data.id,
      organizationId: data.organizationId,
      name: data.name,
      slug: data.slug,
      description: data.description ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    const workspace: Workspace = {
      id: data.defaultWorkspaceId,
      projectId: data.id,
      name: 'Default',
      slug: 'default',
      description: null,
      colour: 'green',
      createdBy: data.createdBy ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    const pm = this.t.projectMembers
    const m = aliasedTable(this.t.member, 'creator_member')
    await atomically(this.db, (tx) => [
      tx.insert(this.table).values(project),
      tx.insert(this.t.workspaces).values(workspace),
      ...(data.createdBy
        ? [
            tx.insert(pm).select(
              tx
                .select({
                  projectId: sql`${data.id}`,
                  userId: m.userId,
                  role: sql`'admin'`,
                  createdBy: sql`${data.createdBy}`,
                  createdAt: sql`${now}`,
                })
                .from(m)
                .where(
                  and(
                    eq(m.organizationId, data.organizationId),
                    eq(m.userId, data.createdBy),
                    sql`${m.role} not in ('owner', 'admin')`,
                  ),
                ),
            ),
          ]
        : []),
    ])
    return { project, workspace }
  }

  async getById(id: string): Promise<Project | null> {
    const p = this.table
    const rows = await this.db
      .select({ ...this.recordColumns(), lockedBy: p.lockedBy, lockedAt: p.lockedAt })
      .from(p)
      .where(eq(p.id, id))
      .limit(1)
    return rows[0] ?? null
  }

  /** A project as its own endpoints answer it: each column by name, and no lock columns. */
  private recordColumns() {
    const p = this.table
    return {
      id: p.id,
      organizationId: p.organizationId,
      name: p.name,
      slug: p.slug,
      description: p.description,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }
  }

  /**
   * Where a move left the project, with both organizations' names for the
   * audit log and the mover's role in the target, which says why a move that
   * did not happen was refused — one statement. Null when the project is gone.
   */
  async getMoveOutcome(
    id: string,
    fromId: string,
    toId: string,
    moverId: string,
  ): Promise<ProjectMoveOutcome | null> {
    const o = aliasedTable(this.t.organization, 'mo')
    const m = aliasedTable(this.t.member, 'mom')
    const name = (orgId: string) =>
      sql<string | null>`(select ${o.name} from ${aliasedFrom(o)} where ${o.id} = ${orgId})`
    const rows = await this.db
      .select({
        organizationId: this.table.organizationId,
        lockedAt: this.table.lockedAt,
        updatedAt: this.table.updatedAt,
        fromName: name(fromId),
        toName: name(toId),
        moverTargetRole: sql<
          string | null
        >`(select ${m.role} from ${aliasedFrom(m)} where ${m.organizationId} = ${toId} and ${m.userId} = ${moverId} limit 1)`,
        stillDeployed: stillDeployedCount(this.t, { projectId: id }),
      })
      .from(this.table)
      .where(eq(this.table.id, id))
      .limit(1)
    return rows[0] ?? null
  }

  /** How many projects the organization still has: deleting it waits for them. */
  async countByOrganization(organizationId: string): Promise<number> {
    const rows = await this.db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(this.table)
      .where(eq(this.table.organizationId, organizationId))
    return rows[0]?.n ?? 0
  }

  /**
   * Each project the viewer can open, with its workspaces and health as
   * the viewer may see them.
   */
  async listByOrganization(
    organizationId: string,
    userId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ProjectListItem>> {
    const p = aliasedTable(this.table, 'p')
    const locker = aliasedTable(this.t.user, 'locker')
    const pm = aliasedTable(this.t.projectMembers, 'vpm')
    const viewer = { userId, organizationId: p.organizationId }
    const limit = clampLimit(pagination?.limit)
    const conditions = [
      eq(p.organizationId, organizationId),
      this.fields.roles.projectVisible(userId, {
        organizationId: p.organizationId,
        projectId: p.id,
      }),
    ]
    if (pagination?.cursor) {
      const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
      conditions.push(
        or(lt(p.createdAt, timestamp), and(eq(p.createdAt, timestamp), lt(p.id, cursorId)))!,
      )
    }
    const rows = await this.db
      .select({
        project: p,
        workspaces: this.fields.workspaceChips(p.id, viewer),
        health: this.fields.projectHealth(p.id, viewer),
        lockedByName: locker.name,
        lockedWorkspaces: this.fields.lockedWorkspaceNames(p.id),
        orgRole: this.fields.roles.orgRoleOf(userId, p.organizationId),
        projectGrant: pm.role,
      })
      .from(p)
      .leftJoin(
        locker,
        and(eq(locker.id, p.lockedBy), this.fields.inOrganization(locker.id, p.organizationId)),
      )
      .leftJoin(pm, and(eq(pm.projectId, p.id), eq(pm.userId, userId)))
      .where(and(...conditions))
      .orderBy(desc(p.createdAt), desc(p.id))
      .limit(limit + 1)
    const overviews: ProjectListItem[] = rows.map(
      (row: {
        project: Project
        workspaces: unknown
        health: ProjectOverview['health']
        lockedByName: string | null
        lockedWorkspaces: unknown
        orgRole: string | null
        projectGrant: ProjectOverview['viewer']['projectGrant']
      }) => ({
        ...row.project,
        workspaces: readJsonArray<WorkspaceChip>(row.workspaces),
        health: row.health,
        lockedByName: row.lockedByName,
        lockedWorkspaces: readJsonArray<string>(row.lockedWorkspaces),
        viewer: { orgRole: row.orgRole, projectGrant: row.projectGrant, workspaceGrant: null },
      }),
    )
    return paginateResults(overviews, limit, (r) => r.createdAt)
  }

  /** The organization check rides in the WHERE — one statement, no prior read. */
  async update(
    id: string,
    organizationId: string,
    data: { name?: string; slug?: string; description?: string },
  ): Promise<ProjectRecordRow | null> {
    // Named columns, never the caller's object: an edit sets these three and no others.
    const { name, slug, description } = data
    const rows = await this.db
      .update(this.table)
      .set({ name, slug, description, updatedAt: new Date().toISOString() })
      .where(and(eq(this.table.id, id), eq(this.table.organizationId, organizationId)))
      .returning(this.recordColumns())
    return rows[0] ?? null
  }

  /**
   * Neither the project nor a workspace in it may be locked, and none of its
   * workflows may still be deployed (their rows and the project's own accounts
   * go with it, and the Workers would go on running with nothing left to take
   * them down); checked in the statement, with the project's row held first so
   * a workspace lock being set at the same moment is either seen or waits for
   * the delete.
   */
  async delete(id: string, organizationId: string): Promise<boolean> {
    const w = aliasedTable(this.t.workspaces, 'lw')
    const rows = await holdingProjectRow<{ id: string }[]>(
      this.db,
      this.dialect,
      this.table,
      id,
      'update',
      (db) =>
        db
          .delete(this.table)
          .where(
            and(
              eq(this.table.id, id),
              eq(this.table.organizationId, organizationId),
              isNull(this.table.lockedAt),
              notExists(
                db
                  .select({ one: sql`1` })
                  .from(w)
                  .where(and(eq(w.projectId, id), sql`${w.lockedAt} is not null`)),
              ),
              sql`not (${stillDeployed(this.t, { projectId: id })})`,
            ),
          )
          .returning({ id: this.table.id }),
    )
    return rows.length > 0
  }

  async getLocks(id: string, organizationId: string): Promise<ProjectLocks | null> {
    const p = aliasedTable(this.table, 'p')
    const rows = await this.db
      .select({
        lockedAt: p.lockedAt,
        // Bound to the id: a select without joins leaves its columns unqualified,
        // and the subquery's own table would claim them.
        lockedWorkspaces: this.fields.lockedWorkspaceNames(id),
        stillDeployed: stillDeployedCount(this.t, { projectId: id }),
      })
      .from(p)
      .where(and(eq(p.id, id), eq(p.organizationId, organizationId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      ownLock: row.lockedAt !== null,
      lockedWorkspaces: readJsonArray<string>(row.lockedWorkspaces),
      stillDeployed: row.stillDeployed,
    }
  }

  async setLock(
    id: string,
    organizationId: string,
    userId: string,
    locked: boolean,
  ): Promise<LockRow | null> {
    return writeChanging<Omit<LockRow, 'changed'>>((match) =>
      this.db
        .update(this.table)
        .set(lockValues(this.table, userId, locked))
        .where(
          and(
            eq(this.table.id, id),
            eq(this.table.organizationId, organizationId),
            lockState(this.table, locked, match),
          ),
        )
        .returning(lockReturning(this.table, this.t.user, this.fields, organizationId)),
    )
  }
}

/** How a switch write matches its row: only while it still needs the change, or only once it is already so. */
export type SwitchMatch = 'changing' | 'already'

/** Matches a row by its lock's state: not yet `locked` (`changing`), or already (`already`). */
export function lockState(table: AnyTable, locked: boolean, match: SwitchMatch): SQL {
  const isOn = isNotNull(table.lockedAt)
  const isOff = isNull(table.lockedAt)
  return locked === (match === 'already') ? isOn : isOff
}

/**
 * Runs a switch write so it says whether it changed anything: first only
 * where the switch still needs the change; when that matches nothing, only
 * where it is already so — a write that changes nothing and reads the row
 * back. Neither can undo the other's flip, so the log's last word is the
 * row's state. When neither matches, someone flipped it in between: the pair
 * runs once more, and then nothing matching means gone or refused.
 */
export async function writeChanging<T>(
  write: (match: SwitchMatch) => Promise<T[]>,
): Promise<(T & { changed: boolean }) | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const [changed] = await write('changing')
    if (changed) return { ...changed, changed: true }
    const [already] = await write('already')
    if (already) return { ...already, changed: false }
  }
  return null
}

/**
 * The columns a lock write sets: turning on a lock that is already on keeps
 * who set it and when, so two people flipping it on leave the first. A lock
 * is on when `locked_at` is set; one with no setter on record gets this one.
 */
export function lockValues(table: AnyTable, userId: string, locked: boolean) {
  if (!locked) return { lockedBy: null, lockedAt: null }
  return {
    lockedBy: sql`case when ${table.lockedAt} is null then ${userId} else coalesce(${table.lockedBy}, ${userId}) end`,
    lockedAt: sql`coalesce(${table.lockedAt}, ${new Date().toISOString()})`,
  }
}

/**
 * The lock as the write left it, with the setter's name read in the same
 * statement while they are in `organizationId`. Every column is spelled out
 * with its table: RETURNING renders columns bare, and a bare one inside the
 * subquery would bind to the innermost table that has it.
 */
export function lockReturning(
  table: AnyTable,
  users: AnyTable,
  fields: OverviewFields,
  organizationId: SQL | string,
) {
  const col = (t: string, c: string) => sql`${sql.identifier(t)}.${sql.identifier(c)}`
  const lockedBy = col(getTableName(table), 'locked_by')
  const lockerId = col('locker', users.id.name)
  return {
    lockedBy: table.lockedBy,
    lockedAt: table.lockedAt,
    lockedByName: sql<
      string | null
    >`(select ${col('locker', users.name.name)} from ${sql.identifier(getTableName(users))} ${sql.identifier('locker')} where ${lockerId} = ${lockedBy} and ${fields.inOrganization(lockerId, organizationId)})`,
  }
}
