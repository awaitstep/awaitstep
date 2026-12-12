import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  aliasedTable,
  getTableName,
} from 'drizzle-orm'
import type {
  CallTargetsOutOfReach,
  SharedWorkflowFilter,
  SharedWorkflowRow,
  SharingRow,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import type { Dialect } from './json-array.js'
import { OverviewFields, type OverviewTables } from './overview-fields.js'
import { writeChanging } from './projects.js'
import { callReach } from './call-targets.js'

/**
 * Sharing a workflow or function to its project (B6): the switch, and the
 * lists every workspace and the project's Shared library read. Sharing
 * publishes what an item is and where it lives, never its code.
 */
export class SharedWorkflowsAdapter {
  private fields: OverviewFields

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: OverviewTables,
    dialect: Dialect,
  ) {
    this.fields = new OverviewFields(t, dialect)
  }

  /**
   * Turns the share on or off while the workflow is still in `workspaceId`,
   * the workspace whose `share` right the caller was judged on. Sharing again
   * keeps the first sharer and time, as a lock does. Null when the workflow
   * is gone or has moved meanwhile.
   */
  async setShared(
    id: string,
    workspaceId: string,
    userId: string,
    shared: boolean,
  ): Promise<SharingRow | null> {
    const wf = this.t.workflows
    const values = shared
      ? {
          sharedBy: sql`case when ${wf.sharedAt} is null then ${userId} else coalesce(${wf.sharedBy}, ${userId}) end`,
          sharedAt: sql`coalesce(${wf.sharedAt}, ${new Date().toISOString()})`,
        }
      : { sharedBy: null, sharedAt: null }
    return writeChanging<Omit<SharingRow, 'changed'>>((match) =>
      this.db
        .update(wf)
        .set(values)
        .where(
          and(
            eq(wf.id, id),
            eq(wf.workspaceId, workspaceId),
            shared === (match === 'already') ? isNotNull(wf.sharedAt) : isNull(wf.sharedAt),
          ),
        )
        .returning(this.sharingReturning()),
    )
  }

  /**
   * Which of `names` a workflow may not call. A name is a workflow's or
   * function's id, or what one of its deployments is deployed as (never its
   * display name, which two projects may share). A Cloudflare workflow is
   * named as its Worker is, so that one name covers both. One it may call is in its
   * own workspace, or shared to the project they are both in. A name is
   * `unreachable` only when everything it names is out of reach; a name that
   * is no workflow of the organization is `unknown` (it is not AwaitStep's:
   * the caller decides whether that is allowed). Names match without regard
   * to case: a deploy lowercases the Worker name, so `AWAITSTEP-<id>` names
   * the same Worker as `awaitstep-<id>`. A name that names the caller and
   * nothing else is in `self`: each run would start another. One statement
   * for all of them.
   */
  async unreachableCallTargets(
    workflowId: string,
    organizationId: string,
    names: readonly string[],
  ): Promise<CallTargetsOutOfReach> {
    const asked = [...new Set(names)]
    if (asked.length === 0) return { unreachable: [], unknown: [], self: [], ids: [] }
    const folded = [...new Set(asked.map((name) => name.toLowerCase()))]
    const wf = this.t.workflows
    const dep = this.t.deployments
    const caller = aliasedTable(wf, 'caller')
    const reached = sql<number>`case when ${callReach(caller, wf)} then 1 else 0 end`
    const rows: {
      id: string
      name: string
      kind: string
      serviceName: string | null
      reached: number
    }[] = await this.db
      .selectDistinct({
        id: wf.id,
        name: wf.name,
        kind: wf.kind,
        serviceName: dep.serviceName,
        reached,
      })
      .from(wf)
      .innerJoin(this.t.projects, eq(this.t.projects.id, wf.projectId))
      .innerJoin(caller, eq(caller.id, workflowId))
      .leftJoin(
        dep,
        and(
          eq(dep.workflowId, wf.id),
          eq(dep.status, 'success'),
          inArray(sql`lower(${dep.serviceName})`, folded),
        ),
      )
      .where(
        and(
          eq(this.t.projects.organizationId, organizationId),
          or(inArray(sql`lower(${wf.id})`, folded), isNotNull(dep.id)),
        ),
      )
    const within = new Set<string | null>()
    const named = new Set<string | null>()
    const others = new Set<string | null>()
    for (const row of rows) {
      for (const name of [row.id, row.serviceName]) {
        const key = name?.toLowerCase() ?? null
        named.add(key)
        if (Number(row.reached) === 1) within.add(key)
        if (row.id !== workflowId) others.add(key)
      }
    }
    const askedIds = new Set(asked)
    const ids = new Map<string, { id: string; name: string; kind: 'workflow' | 'script' }>()
    for (const row of rows) {
      if (askedIds.has(row.id)) {
        ids.set(row.id, {
          id: row.id,
          name: row.name,
          kind: row.kind === 'script' ? 'script' : 'workflow',
        })
      }
    }
    return {
      ids: [...ids.values()],
      self: asked.filter(
        (name) => named.has(name.toLowerCase()) && !others.has(name.toLowerCase()),
      ),
      unreachable: asked.filter(
        (name) => named.has(name.toLowerCase()) && !within.has(name.toLowerCase()),
      ),
      unknown: asked.filter((name) => !named.has(name.toLowerCase())),
    }
  }

  /**
   * The share as the write left it, with the sharer's name read in the same
   * statement while they are in the workflow's organization. Columns are
   * spelled out with their table: RETURNING renders them bare, and a bare one
   * inside the subqueries would bind to the innermost table that has it.
   */
  private sharingReturning() {
    const wf = this.t.workflows
    const users = this.t.user
    const projects = this.t.projects
    const col = (t: string, c: string) => sql`${sql.identifier(t)}.${sql.identifier(c)}`
    const own = (c: string) => col(getTableName(wf), c)
    const sharerId = col('sharer', users.id.name)
    const organizationId = sql`(select ${col('sp', projects.organizationId.name)} from ${sql.identifier(getTableName(projects))} ${sql.identifier('sp')} where ${col('sp', projects.id.name)} = ${own(wf.projectId.name)})`
    return {
      sharedBy: wf.sharedBy,
      sharedAt: wf.sharedAt,
      sharedByName: sql<
        string | null
      >`(select ${col('sharer', users.name.name)} from ${sql.identifier(getTableName(users))} ${sql.identifier('sharer')} where ${sharerId} = ${own(wf.sharedBy.name)} and ${this.fields.inOrganization(sharerId, organizationId)})`,
    }
  }

  /**
   * The project's shared items, newest share first, with the workspace each
   * comes from and the viewer's role there — one statement. Items in
   * workspaces hidden from the viewer are listed too: sharing publishes them
   * to the project.
   */
  async list(
    filter: SharedWorkflowFilter,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<SharedWorkflowRow>> {
    const limit = clampLimit(pagination?.limit)
    const wf = aliasedTable(this.t.workflows, 'sw')
    const w = aliasedTable(this.t.workspaces, 'sws')
    const sharer = aliasedTable(this.t.user, 'sharer')
    const conditions = [eq(wf.projectId, filter.projectId), isNotNull(wf.sharedAt)]
    if (filter.exceptWorkspaceId) conditions.push(ne(wf.workspaceId, filter.exceptWorkspaceId))
    if (filter.kind) conditions.push(eq(wf.kind, filter.kind))
    if (pagination?.cursor) {
      const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
      conditions.push(
        or(lt(wf.sharedAt, timestamp), and(eq(wf.sharedAt, timestamp), lt(wf.id, cursorId)))!,
      )
    }
    const rows = await this.db
      .select({
        id: wf.id,
        name: wf.name,
        kind: wf.kind,
        deployedVersion: this.fields.latestDeployedVersion(wf),
        sharedAt: wf.sharedAt,
        sharedBy: wf.sharedBy,
        sharedByName: sharer.name,
        from: { id: w.id, slug: w.slug, name: w.name, colour: w.colour },
        viewerRole: this.fields.roles.workspaceRoleOf(filter.viewer, {
          organizationId: filter.organizationId,
          projectId: filter.projectId,
          workspaceId: w.id,
        }),
      })
      .from(wf)
      .innerJoin(w, eq(w.id, wf.workspaceId))
      .leftJoin(
        sharer,
        and(
          eq(sharer.id, wf.sharedBy),
          this.fields.inOrganization(sharer.id, filter.organizationId),
        ),
      )
      .where(and(...conditions))
      .orderBy(desc(wf.sharedAt), desc(wf.id))
      .limit(limit + 1)
    return paginateResults(rows as SharedWorkflowRow[], limit, (row) => row.sharedAt)
  }
}
