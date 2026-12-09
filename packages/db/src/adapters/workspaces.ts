import { and, asc, eq, isNull, ne, notExists, sql, aliasedTable, type SQL } from 'drizzle-orm'
import type {
  MovedWorkflow,
  CreateWorkspaceData,
  LockRow,
  WorkspaceLocks,
  UpdateWorkspaceData,
  Workspace,
  WorkspaceRecordRow,
  WorkspaceGrant,
  WorkspaceOverview,
  WorkspacePersonRow,
  WorkspacePeopleRead,
} from '../types.js'
import { atomicallyReturning } from './atomic.js'
import { boundFields, insertWhereQuery } from './insert-where.js'
import { aliasedFrom, fieldOf, idList, readJsonArray, type Dialect } from './json-array.js'
import { OverviewFields, type OverviewTables } from './overview-fields.js'
import { lockReturning, lockState, lockValues, writeChanging } from './projects.js'
import { holdingProjectRow } from './project-row.js'
import { stillDeployed, stillDeployedCount } from './still-deployed.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

const DAY_MS = 24 * 60 * 60 * 1000

export class WorkspacesAdapter {
  private fields: OverviewFields

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: OverviewTables,
    private dialect: Dialect,
  ) {
    this.fields = new OverviewFields(t, dialect)
  }

  /**
   * The project's workspaces the viewer can open, with their counts and
   * people, oldest first: the switcher's order.
   */
  async listByProject(
    projectId: string,
    userId: string,
    people: WorkspacePeopleRead = 'addressed',
    now = new Date(),
  ): Promise<WorkspaceOverview[]> {
    const p = aliasedTable(this.t.projects, 'p')
    const w = aliasedTable(this.t.workspaces, 'w')
    const pm = aliasedTable(this.t.projectMembers, 'vpm')
    const wm = aliasedTable(this.t.workspaceMembers, 'vwm')
    const creator = aliasedTable(this.t.user, 'creator')
    const locker = aliasedTable(this.t.user, 'locker')
    const since = new Date(now.getTime() - DAY_MS).toISOString()
    const roles = this.fields.roles
    const orgRole = roles.orgRoleOf(userId, p.organizationId)
    const rows = await this.db
      .select({
        workspace: w,
        counts: this.fields.workspaceCounts(w.id, since),
        createdByName: creator.name,
        lockedByName: locker.name,
        projectName: p.name,
        projectLockedAt: p.lockedAt,
        siblings: this.fields.workspaceCount(p.id),
        // The roster is a list per workspace with a session read per person:
        // built only for a reader who is sent it, with the addresses they may see.
        members:
          people === 'none'
            ? sql`null`
            : this.fields.workspacePeople(w.id, p.id, p.organizationId, {
                ...(people === 'named' && { emailOnlyOf: userId }),
              }),
        orgRole,
        projectGrant: pm.role,
        workspaceGrant: wm.role,
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .leftJoin(pm, and(eq(pm.projectId, p.id), eq(pm.userId, userId)))
      .leftJoin(wm, and(eq(wm.workspaceId, w.id), eq(wm.userId, userId)))
      .leftJoin(creator, eq(creator.id, w.createdBy))
      .leftJoin(
        locker,
        and(eq(locker.id, w.lockedBy), this.fields.inOrganization(locker.id, p.organizationId)),
      )
      .where(
        and(
          eq(w.projectId, projectId),
          sql`${roles.workspaceRole(orgRole, pm.role, wm.role)} is not null`,
        ),
      )
      .orderBy(asc(w.createdAt), asc(w.id))
    return rows.map(
      (row: {
        workspace: Workspace
        counts: WorkspaceOverview['counts']
        createdByName: string | null
        lockedByName: string | null
        projectName: string
        projectLockedAt: string | null
        siblings: number
        members: unknown
        orgRole: string | null
        projectGrant: WorkspaceOverview['viewer']['projectGrant']
        workspaceGrant: WorkspaceGrant | null
      }) => ({
        ...row.workspace,
        counts: row.counts,
        createdByName: row.createdByName,
        lockedByName: row.lockedByName,
        projectName: row.projectName,
        projectLockedAt: row.projectLockedAt,
        siblings: row.siblings,
        members: readJsonArray<WorkspacePersonRow>(row.members),
        viewer: {
          orgRole: row.orgRole,
          projectGrant: row.projectGrant,
          workspaceGrant: row.workspaceGrant,
        },
      }),
    )
  }

  /**
   * Null when another workspace in the project already has the slug: the
   * check is part of the insert, so two creates racing for one slug can't
   * both get it. The project's existence was established by the caller.
   *
   * With `members` ("Who can get in → choose people"), the workspace and
   * their rows are one unit, and the workspace is written only while every
   * one of them is in the project's organization: null then too, with
   * nothing written, and the caller reads once to tell which it was.
   */
  async create(
    data: CreateWorkspaceData,
    members: { userId: string; role: WorkspaceGrant }[] = [],
  ): Promise<Workspace | null> {
    const now = new Date().toISOString()
    const row: Workspace = {
      id: data.id,
      projectId: data.projectId,
      name: data.name,
      slug: data.slug,
      description: data.description ?? null,
      colour: data.colour ?? 'green',
      createdBy: data.createdBy ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    const p = this.t.projects
    const taken = aliasedTable(this.t.workspaces, 'taken')
    const m = aliasedTable(this.t.member, 'cm')
    const mp = aliasedTable(this.t.projects, 'cmp')
    // Everyone named is in the project's organization, counted in the insert itself.
    const everyoneBelongs =
      members.length > 0
        ? sql`(select count(*) from ${aliasedFrom(m)} inner join ${aliasedFrom(mp)} on ${mp.organizationId} = ${m.organizationId} where ${mp.id} = ${data.projectId} and ${m.userId} in ${idList(
            this.dialect,
            members.map((member) => member.userId),
          )}) = ${new Set(members.map((member) => member.userId)).size}`
        : undefined
    const insert = (tx: AnyDb) =>
      insertWhereQuery(
        tx,
        this.t.workspaces,
        { ...row },
        p,
        and(
          eq(p.id, data.projectId),
          notExists(
            tx
              .select({ id: taken.id })
              .from(taken)
              .where(and(eq(taken.projectId, data.projectId), eq(taken.slug, data.slug))),
          ),
          everyoneBelongs,
        )!,
      )
    if (members.length === 0) {
      const inserted: unknown[] = await insert(this.db)
      return inserted.length > 0 ? row : null
    }
    const wm = this.t.workspaceMembers
    const created = aliasedTable(this.t.workspaces, 'cw')
    const roles = this.fields.roles
    const results = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      insert(tx),
      // Each person's row is written only once the workspace was, and only
      // when it counts above what the project already gives them.
      ...members.map((member) =>
        tx
          .insert(wm)
          .select(
            tx
              .select(
                boundFields(wm, {
                  workspaceId: data.id,
                  userId: member.userId,
                  role: member.role,
                  createdBy: data.createdBy ?? null,
                  createdAt: now,
                }),
              )
              .from(m)
              .innerJoin(mp, eq(mp.organizationId, m.organizationId))
              .where(
                and(
                  eq(mp.id, data.projectId),
                  eq(m.userId, member.userId),
                  sql`exists (select 1 from ${aliasedFrom(created)} where ${created.id} = ${data.id})`,
                  sql`${roles.rank(member.role)} > ${roles.rank(roles.inheritedWorkspaceRole(m.role, roles.projectGrantOf(member.userId, mp.id)))}`,
                ),
              ),
          )
          .returning({ id: wm.userId }),
      ),
    ])
    return (results[0]?.length ?? 0) > 0 ? row : null
  }

  async getById(id: string): Promise<WorkspaceRecordRow | null> {
    const w = this.t.workspaces
    const rows = await this.db.select(this.recordColumns()).from(w).where(eq(w.id, id)).limit(1)
    return rows[0] ?? null
  }

  /** A workspace as its own endpoints answer it: each column by name, and no lock columns. */
  private recordColumns() {
    const w = this.t.workspaces
    return {
      id: w.id,
      projectId: w.projectId,
      name: w.name,
      slug: w.slug,
      description: w.description,
      colour: w.colour,
      createdBy: w.createdBy,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    }
  }

  /**
   * Null when the row is gone — or, with a `slug`, when a sibling already uses it.
   * A `slugFromName` replaces the slug only while it is still `default` and no
   * sibling has it; otherwise the slug stays and the rename goes through.
   */
  async update(id: string, data: UpdateWorkspaceData): Promise<WorkspaceRecordRow | null> {
    // Named columns, never the caller's object: an edit sets these four and no others.
    const { slugFromName, name, description, colour } = data
    const fields: Omit<UpdateWorkspaceData, 'slugFromName' | 'slug'> & { slug?: string | SQL } = {
      name,
      description,
      colour,
      slug: data.slug,
    }
    const w = this.t.workspaces
    const taken = aliasedTable(this.t.workspaces, 'taken')
    const fromName = aliasedTable(this.t.workspaces, 'from_name')
    const conditions = [eq(w.id, id)]
    if (data.slug !== undefined) {
      // The table being updated is not aliased, so the outer reference is spelled out.
      conditions.push(
        notExists(
          this.db
            .select({ id: taken.id })
            .from(taken)
            .where(
              and(
                eq(taken.projectId, sql.raw('"workspaces"."project_id"')),
                eq(taken.slug, data.slug),
                ne(taken.id, id),
              ),
            ),
        ),
      )
    }
    if (slugFromName !== undefined && fields.slug === undefined) {
      fields.slug = sql`case when ${w.slug} = 'default' and not exists (select 1 from ${aliasedFrom(fromName)} where ${fromName.projectId} = ${w.projectId} and ${fromName.slug} = ${slugFromName} and ${fromName.id} <> ${id}) then ${slugFromName} else ${w.slug} end`
    }
    const rows = await this.db
      .update(w)
      .set({ ...fields, updatedAt: new Date().toISOString() })
      .where(and(...conditions))
      .returning(this.recordColumns())
    return rows[0] ?? null
  }

  /**
   * Deletes the workspace unless it is its project's last one, it or its
   * project is locked, or a workflow in it is still deployed (the per-workflow
   * rule: its Worker would go on running with nothing left to take it down) —
   * checked in the statement, with the project's row held first, so two
   * deletes racing cannot empty a project and a lock set at the same moment
   * is seen. False when nothing was deleted.
   */
  async deleteUnlessBlocked(id: string): Promise<boolean> {
    const w = this.t.workspaces
    const sibling = aliasedTable(this.t.workspaces, 'sibling')
    const self = aliasedTable(this.t.workspaces, 'self')
    // "Not the project's last workspace", by its own aliased lookup bound to the id.
    const deletable = sql`exists (select 1 from ${aliasedFrom(self)} where ${self.id} = ${id} and (select count(*) from ${aliasedFrom(sibling)} where ${sibling.projectId} = ${self.projectId}) > 1)`
    const remove = (db: AnyDb) =>
      db
        .delete(w)
        .where(
          and(
            eq(w.id, id),
            isNull(w.lockedAt),
            notExists(this.projectLocked(id)),
            deletable,
            sql`not (${stillDeployed(this.t, { workspaceId: id })})`,
          ),
        )
        .returning({ id: w.id })
    // Its keys go with it by the column's cascade, on both dialects. The
    // hold leaves the project's key alone, so inserts under it don't wait.
    const rows = await holdingProjectRow<{ id: string }[]>(
      this.db,
      this.dialect,
      this.t.projects,
      this.projectOf(id),
      'no key update',
      remove,
    )
    return rows.length > 0
  }

  /** The workspace's organization, bound to its id: a subquery with a join, so its columns are qualified. */
  private organizationOf(id: string): SQL {
    const own = aliasedTable(this.t.workspaces, 'org_ws')
    const p = aliasedTable(this.t.projects, 'org_p')
    return sql`(${this.db
      .select({ organizationId: p.organizationId })
      .from(own)
      .innerJoin(p, eq(p.id, own.projectId))
      .where(eq(own.id, id))})`
  }

  private projectOf(id: string) {
    const own = aliasedTable(this.t.workspaces, 'own')
    return this.db.select({ projectId: own.projectId }).from(own).where(eq(own.id, id))
  }

  /** The workspace's project is locked: bound to the id, so it names no outer table. */
  private projectLocked(id: string) {
    const lp = aliasedTable(this.t.projects, 'lp')
    const own = aliasedTable(this.t.workspaces, 'lw')
    return this.db
      .select({ one: sql`1` })
      .from(lp)
      .innerJoin(own, eq(own.projectId, lp.id))
      .where(and(eq(own.id, id), sql`${lp.lockedAt} is not null`))
  }

  async getLocks(id: string): Promise<WorkspaceLocks | null> {
    const w = aliasedTable(this.t.workspaces, 'w')
    const p = aliasedTable(this.t.projects, 'p')
    const rows = await this.db
      .select({
        lockedAt: w.lockedAt,
        projectLockedAt: p.lockedAt,
        projectName: p.name,
        siblings: this.fields.workspaceCount(p.id),
        stillDeployed: stillDeployedCount(this.t, { workspaceId: id }),
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(eq(w.id, id))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      ownLock: row.lockedAt !== null,
      lockedByProject: row.projectLockedAt !== null ? row.projectName : null,
      isLastWorkspace: row.siblings === 1,
      stillDeployed: row.stillDeployed,
    }
  }

  /**
   * Refused (null) while the project is locked: its lock decides for every
   * workspace in it. Holds the project's row shared, so a project delete or
   * lock in flight either finishes first or waits for this.
   */
  async setLock(id: string, userId: string, locked: boolean): Promise<LockRow | null> {
    const w = this.t.workspaces
    return writeChanging<Omit<LockRow, 'changed'>>((match) =>
      holdingProjectRow<Omit<LockRow, 'changed'>[]>(
        this.db,
        this.dialect,
        this.t.projects,
        this.projectOf(id),
        'share',
        (db) =>
          db
            .update(w)
            .set(lockValues(w, userId, locked))
            .where(
              and(eq(w.id, id), notExists(this.projectLocked(id)), lockState(w, locked, match)),
            )
            .returning(lockReturning(w, this.t.user, this.fields, this.organizationOf(id))),
      ),
    )
  }

  /**
   * Moves `workflowIds` from one workspace to another in the same project.
   * The statement carries its own checks, so nothing is read before it: the
   * target is the source's project's, and `movedBy` may edit there (Editor or
   * Admin). A target elsewhere, or one they cannot build in, moves nothing.
   * Answers what moved, each with the target's name.
   */
  async moveWorkflows(
    fromWorkspaceId: string,
    toWorkspaceId: string,
    workflowIds: string[],
    movedBy: string,
  ): Promise<MovedWorkflow[]> {
    if (workflowIds.length === 0) return []
    const wf = this.t.workflows
    const source = aliasedTable(this.t.workspaces, 'source')
    const target = aliasedTable(this.t.workspaces, 'target')
    const named = aliasedTable(this.t.workspaces, 'moved_to')
    const sameProject = sql`exists (select 1 from ${aliasedFrom(source)} inner join ${aliasedFrom(target)} on ${target.projectId} = ${source.projectId} where ${source.id} = ${fromWorkspaceId} and ${target.id} = ${toWorkspaceId})`
    const rows: MovedWorkflow[] = await this.db
      .update(wf)
      .set({ workspaceId: toWorkspaceId, updatedAt: new Date().toISOString() })
      .where(
        and(
          // One bound list, however many ids: D1 binds at most 100 parameters.
          sql`${wf.id} in ${idList(this.dialect, workflowIds)}`,
          eq(wf.workspaceId, fromWorkspaceId),
          sameProject,
          this.fields.roles.workflowEditable(movedBy, toWorkspaceId),
        ),
      )
      .returning({
        id: wf.id,
        name: wf.name,
        // fieldOf: a RETURNING of one table would strip the subquery's qualifiers.
        movedTo: fieldOf(
          sql<string>`(select ${named.name} from ${aliasedFrom(named)} where ${named.id} = ${toWorkspaceId})`,
        ),
      })
    return rows
  }
}
