import { aliasedTable, and, asc, eq, gt, or, sql, type SQL } from 'drizzle-orm'
import type {
  OrgMemberListRow,
  ProjectWideRow,
  ProjectWorkspaceRow,
  WorkspaceMemberRow,
} from '../member-list-types.js'
import {
  clampLimit,
  decodeNameCursor,
  paginateByName,
  type PaginatedResult,
  type PaginationParams,
} from '../pagination.js'
import { aliasedFrom, fieldOf, readJsonArray, type Dialect } from './json-array.js'
import { memberPlaces, namedTo, projectGrants, readMemberPlaces } from './org-people.js'
import { RoleFields, type AccessTables } from './role-fields.js'
import { toIsoTimestamp } from '../schema/pg/iso-timestamp.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const ORG_ADMINS = sql.raw(`('owner', 'admin')`)

/** The members pages' lists, by name, a page at a time: one statement each. */
export class MemberListsAdapter {
  private roles: RoleFields

  constructor(
    private db: AnyTable,
    private t: AccessTables,
    private dialect: Dialect,
  ) {
    this.roles = new RoleFields(t)
  }

  async orgMembers(
    organizationId: string,
    viewerId: string,
    { seeAll, ...page }: { seeAll: boolean } & PaginationParams,
  ): Promise<PaginatedResult<OrgMemberListRow>> {
    const m = aliasedTable(this.t.member, 'm')
    const u = aliasedTable(this.t.user, 'u')
    const { t, roles, dialect } = this
    const { limit, after } = this.page(u, page)
    const rows: (OrgMemberListRow & { places: unknown })[] = await this.db
      .select({
        ...this.person(u),
        role: m.role,
        places: fieldOf(memberPlaces(viewerId, { t, roles, dialect, m, u })),
      })
      .from(m)
      .innerJoin(u, eq(u.id, m.userId))
      .where(
        and(
          eq(m.organizationId, organizationId),
          seeAll ? undefined : namedTo(viewerId, organizationId, { t, roles, m, u }),
          after,
        ),
      )
      .orderBy(asc(u.name), asc(u.id))
      .limit(limit + 1)
    return paginateByName(
      rows.map((row) => ({ ...row, places: readMemberPlaces(row.places) })),
      limit,
    )
  }

  async projectWide(
    projectId: string,
    page: PaginationParams = {},
  ): Promise<PaginatedResult<ProjectWideRow>> {
    const { p, m, u, grant } = this.inProject()
    const { limit, after } = this.page(u, page)
    const rows: ProjectWideRow[] = await this.db
      .select({ ...this.person(u), orgRole: m.role, projectGrant: grant.role })
      .from(p)
      .innerJoin(m, eq(m.organizationId, p.organizationId))
      .innerJoin(u, eq(u.id, m.userId))
      .leftJoin(grant, and(eq(grant.projectId, p.id), eq(grant.userId, u.id)))
      .where(
        and(
          eq(p.id, projectId),
          sql`(${m.role} in ${ORG_ADMINS} or ${grant.role} is not null)`,
          after,
        ),
      )
      .orderBy(asc(u.name), asc(u.id))
      .limit(limit + 1)
    return paginateByName(rows, limit)
  }

  async projectWorkspaceOnly(
    projectId: string,
    viewerId: string,
    page: PaginationParams = {},
  ): Promise<PaginatedResult<ProjectWorkspaceRow>> {
    const { p, m, u, grant } = this.inProject()
    const { t, roles, dialect } = this
    const grants = projectGrants(viewerId, { t, roles, dialect, p, u })
    const { limit, after } = this.page(u, page)
    const rows: (ProjectWorkspaceRow & { workspaces: unknown })[] = await this.db
      .select({ ...this.person(u), workspaces: fieldOf(grants.list) })
      .from(p)
      .innerJoin(m, eq(m.organizationId, p.organizationId))
      .innerJoin(u, eq(u.id, m.userId))
      .leftJoin(grant, and(eq(grant.projectId, p.id), eq(grant.userId, u.id)))
      .where(
        and(
          eq(p.id, projectId),
          sql`${m.role} not in ${ORG_ADMINS}`,
          sql`${grant.role} is null`,
          grants.any,
          after,
        ),
      )
      .orderBy(asc(u.name), asc(u.id))
      .limit(limit + 1)
    return paginateByName(
      rows.map((row) => ({ ...row, workspaces: readJsonArray(row.workspaces) })),
      limit,
    )
  }

  async workspaceMembers(
    workspaceId: string,
    which: 'own' | 'inherited',
    page: PaginationParams = {},
  ): Promise<PaginatedResult<WorkspaceMemberRow>> {
    const { p, m, u, grant } = this.inProject()
    const w = aliasedTable(this.t.workspaces, 'mlw')
    const wm = aliasedTable(this.t.workspaceMembers, 'mlwm')
    const s = aliasedTable(this.t.session, 'mls')
    const inherited = this.roles.inheritedWorkspaceRole(sql`${m.role}`, sql`${grant.role}`)
    // What the project gives already counts for more than a grant at or below it.
    const ownGrant = sql`${this.roles.rank(sql`${wm.role}`)} > ${this.roles.rank(inherited)}`
    const { limit, after } = this.page(u, page)
    const rows: WorkspaceMemberRow[] = await this.db
      .select({
        ...this.person(u),
        orgRole: m.role,
        projectGrant: grant.role,
        workspaceGrant: wm.role,
        lastActiveAt: fieldOf(
          sql<
            string | null
          >`(select max(${s.updatedAt}) from ${aliasedFrom(s)} where ${s.userId} = ${u.id})`,
        ),
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .innerJoin(m, eq(m.organizationId, p.organizationId))
      .innerJoin(u, eq(u.id, m.userId))
      .leftJoin(grant, and(eq(grant.projectId, p.id), eq(grant.userId, u.id)))
      .leftJoin(wm, and(eq(wm.workspaceId, w.id), eq(wm.userId, u.id)))
      .where(
        and(
          eq(w.id, workspaceId),
          which === 'own' ? ownGrant : sql`(${inherited} is not null and not (${ownGrant}))`,
          after,
        ),
      )
      .orderBy(asc(u.name), asc(u.id))
      .limit(limit + 1)
    const people = paginateByName(rows, limit)
    if (this.dialect !== 'pg') return people
    return {
      ...people,
      data: people.data.map((row) => ({
        ...row,
        lastActiveAt: row.lastActiveAt ? toIsoTimestamp(row.lastActiveAt) : null,
      })),
    }
  }

  private inProject() {
    return {
      p: aliasedTable(this.t.projects, 'mlp'),
      m: aliasedTable(this.t.member, 'mlm'),
      u: aliasedTable(this.t.user, 'mlu'),
      grant: aliasedTable(this.t.projectMembers, 'mlg'),
    }
  }

  private person(u: AnyTable) {
    return { id: u.id, name: u.name, email: u.email, image: u.image }
  }

  private page(u: AnyTable, { cursor, limit }: PaginationParams): { limit: number; after?: SQL } {
    const from = cursor ? decodeNameCursor(cursor) : null
    return {
      limit: clampLimit(limit),
      after: from
        ? or(gt(u.name, from.name), and(eq(u.name, from.name), gt(u.id, from.id)))
        : undefined,
    }
  }
}
