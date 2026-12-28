import { aliasedTable, and, asc, desc, eq, ne, sql, type SQL } from 'drizzle-orm'
import type {
  BuildPlacesRead,
  ConsentPlaceRow,
  InvitePlaceRow,
  MenuWorkspaceRow,
  MoveOrgRow,
  OrgAdminRow,
  PersonOptionRow,
  PlaceOptionRow,
  ProjectCandidateRow,
  SwitcherOrgRow,
  SwitcherProjectRow,
  SwitcherWorkspaceRow,
  WorkspaceCandidateRow,
  WorkspaceCardRow,
} from '../picker-types.js'
import {
  aliasedFrom,
  jsonArrayOf,
  jsonArrayOfValues,
  readJsonArray,
  type Dialect,
} from './json-array.js'
import { namedTo } from './org-people.js'
import { startsWith } from './text-search.js'
import { OverviewFields, type OverviewTables } from './overview-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const ORG_ADMINS = sql.raw(`('owner', 'admin')`)

// As many as a card's avatar stack shows.
const FIRST_FACES = 3

/**
 * What the dashboard's switchers, pickers and create dialogs read: one
 * statement each, with only the columns that control draws, cut to the places
 * the viewer can open.
 */
export class PickersAdapter {
  private fields: OverviewFields

  constructor(
    private db: AnyTable,
    private t: OverviewTables,
    private dialect: Dialect,
  ) {
    this.fields = new OverviewFields(t, dialect)
  }

  async switcherOrgs(userId: string): Promise<SwitcherOrgRow[]> {
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    return this.db
      .select({
        slug: o.slug,
        name: o.name,
        role: me.role,
        projectCount: this.fields.roles.visibleProjectCount(userId, o.id),
        memberCount: this.fields.memberCount(o.id),
      })
      .from(o)
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .orderBy(asc(o.name), asc(o.id))
  }

  async projectOptions(organizationId: string, viewerId: string): Promise<PlaceOptionRow[]> {
    const p = aliasedTable(this.t.projects, 'pkp')
    return this.db
      .select({ id: p.id, name: p.name })
      .from(p)
      .where(this.openProjects(p, organizationId, viewerId))
      .orderBy(desc(p.createdAt), desc(p.id))
  }

  async switcherProjects(organizationId: string, viewerId: string): Promise<SwitcherProjectRow[]> {
    const p = aliasedTable(this.t.projects, 'pkp')
    const rows = await this.db
      .select({
        slug: p.slug,
        name: p.name,
        workspaces: this.workspacesOf(p, viewerId, (w) => ({ slug: w.slug, name: w.name })),
      })
      .from(p)
      .where(this.openProjects(p, organizationId, viewerId))
      .orderBy(desc(p.createdAt), desc(p.id))
    return rows.map((row: SwitcherProjectRow & { workspaces: unknown }) => ({
      ...row,
      workspaces: readJsonArray(row.workspaces),
    }))
  }

  async invitePlaces(organizationId: string, viewerId: string): Promise<InvitePlaceRow[]> {
    const p = aliasedTable(this.t.projects, 'pkp')
    const rows = await this.db
      .select({
        id: p.id,
        name: p.name,
        workspaces: this.workspacesOf(p, viewerId, (w) => ({ id: w.id, name: w.name })),
      })
      .from(p)
      .where(this.openProjects(p, organizationId, viewerId))
      .orderBy(desc(p.createdAt), desc(p.id))
    return rows.map((row: InvitePlaceRow & { workspaces: unknown }) => ({
      ...row,
      workspaces: readJsonArray(row.workspaces),
    }))
  }

  async buildPlaces(organizationId: string, viewerId: string): Promise<BuildPlacesRead> {
    const o = aliasedTable(this.t.organization, 'pko')
    const p = aliasedTable(this.t.projects, 'pkp')
    const roles = this.fields.roles
    // From the organization, so that someone with nowhere to build still gets a row.
    const rows: {
      slug: string | null
      name: string
      workspaces: unknown
      openCount: number
    }[] = await this.db
      .select({
        slug: p.slug,
        name: p.name,
        workspaces: this.workspacesOf(
          p,
          viewerId,
          (w) => ({ slug: w.slug, name: w.name }),
          (w) => roles.workflowEditable(viewerId, w.id),
        ),
        openCount: roles.visibleProjectCount(viewerId, o.id),
      })
      .from(o)
      .leftJoin(p, and(eq(p.organizationId, o.id), roles.editsIn(viewerId, organizationId, p.id)))
      .where(eq(o.id, organizationId))
      .orderBy(desc(p.createdAt), desc(p.id))
    return {
      hasProjects: (rows[0]?.openCount ?? 0) > 0,
      places: rows.flatMap(({ slug, name, workspaces }) =>
        slug === null ? [] : [{ slug, name, workspaces: readJsonArray(workspaces) }],
      ),
    }
  }

  async consentPlaces(organizationId: string, viewerId: string): Promise<ConsentPlaceRow[]> {
    const p = aliasedTable(this.t.projects, 'pkp')
    const roles = this.fields.roles
    const rows = await this.db
      .select({
        id: p.id,
        name: p.name,
        slug: p.slug,
        projectGrant: roles.projectGrantOf(viewerId, p.id),
        workspaces: this.workspacesOf(p, viewerId, (w) => ({
          id: w.id,
          name: w.name,
          slug: w.slug,
          workspaceGrant: roles.workspaceGrantOf(viewerId, w.id),
        })),
      })
      .from(p)
      .where(this.openProjects(p, organizationId, viewerId))
      .orderBy(asc(p.name), asc(p.id))
    return rows.map((row: ConsentPlaceRow & { workspaces: unknown }) => ({
      ...row,
      workspaces: readJsonArray(row.workspaces),
    }))
  }

  async landingProject(
    organizationId: string,
    viewerId: string,
    recent: string[],
  ): Promise<string | null> {
    const p = aliasedTable(this.t.projects, 'pkp')
    const rank = recent.map((slug, i) => sql`when ${slug} then ${sql.raw(String(i))}`)
    const order =
      rank.length > 0
        ? [
            sql`case ${p.slug} ${sql.join(rank, sql` `)} else ${sql.raw(String(rank.length))} end`,
            asc(p.name),
            asc(p.id),
          ]
        : [desc(p.createdAt), desc(p.id)]
    const rows: { slug: string }[] = await this.db
      .select({ slug: p.slug })
      .from(p)
      .where(this.openProjects(p, organizationId, viewerId))
      .orderBy(...order)
      .limit(1)
    return rows[0]?.slug ?? null
  }

  // Only the projects the viewer can open: a slug a hidden one holds is told
  // by the 409 on create, as before, never by a free read.
  async projectSlugs(organizationId: string, viewerId: string, prefix: string): Promise<string[]> {
    const p = this.t.projects
    const rows: { slug: string }[] = await this.db
      .select({ slug: p.slug })
      .from(p)
      .where(
        and(
          eq(p.organizationId, organizationId),
          startsWith(p.slug, prefix),
          this.fields.roles.projectVisible(viewerId, { organizationId, projectId: p.id }),
        ),
      )
    return rows.map((row) => row.slug)
  }

  async workspaceSlugs(projectId: string, prefix: string): Promise<string[]> {
    const w = this.t.workspaces
    const rows: { slug: string }[] = await this.db
      .select({ slug: w.slug })
      .from(w)
      .where(and(eq(w.projectId, projectId), startsWith(w.slug, prefix)))
    return rows.map((row) => row.slug)
  }

  async people(
    organizationId: string,
    viewerId: string,
    options: { seeAll: boolean; notInWholeProject?: string },
  ): Promise<PersonOptionRow[]> {
    const { m, u } = this.person()
    const project = options.notInWholeProject
    return this.db
      .select({ id: u.id, name: u.name, email: u.email, image: u.image })
      .from(m)
      .innerJoin(u, eq(u.id, m.userId))
      .where(
        and(
          this.named(organizationId, viewerId, options.seeAll, m, u),
          project
            ? sql`${m.role} not in ${ORG_ADMINS} and ${this.fields.roles.projectGrantOf(u.id, project)} is null`
            : undefined,
        ),
      )
      .orderBy(asc(u.name), asc(u.id))
  }

  async orgAdmins(organizationId: string, viewerId: string): Promise<OrgAdminRow[]> {
    const { m, u } = this.person()
    return this.db
      .select({ id: u.id, name: u.name, email: u.email, image: u.image, role: m.role })
      .from(m)
      .innerJoin(u, eq(u.id, m.userId))
      .where(
        and(this.named(organizationId, viewerId, false, m, u), sql`${m.role} in ${ORG_ADMINS}`),
      )
      .orderBy(asc(u.name), asc(u.id))
  }

  async workspaceOptions(projectId: string, viewerId: string): Promise<PlaceOptionRow[]> {
    const { p, w } = this.workspace()
    return this.db
      .select({ id: w.id, name: w.name })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(this.openWorkspaces(p, w, projectId, viewerId))
      .orderBy(asc(w.createdAt), asc(w.id))
  }

  async switcherWorkspaces(projectId: string, viewerId: string): Promise<SwitcherWorkspaceRow[]> {
    const { p, w } = this.workspace()
    return this.db
      .select({
        slug: w.slug,
        name: w.name,
        colour: w.colour,
        createdAt: w.createdAt,
        ...this.builtIn(w),
        members: this.fields.workspaceFaces(w.id, p.id, p.organizationId, FIRST_FACES).count,
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(this.openWorkspaces(p, w, projectId, viewerId))
      .orderBy(asc(w.createdAt), asc(w.id))
  }

  async menuWorkspaces(projectId: string, viewerId: string): Promise<MenuWorkspaceRow[]> {
    const { p, w } = this.workspace()
    return this.db
      .select({
        slug: w.slug,
        name: w.name,
        colour: w.colour,
        workflows: this.builtIn(w).workflows,
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(this.openWorkspaces(p, w, projectId, viewerId))
      .orderBy(asc(w.createdAt), asc(w.id))
  }

  async workspaceCards(projectId: string, viewerId: string): Promise<WorkspaceCardRow[]> {
    const { p, w } = this.workspace()
    const creator = aliasedTable(this.t.user, 'pku')
    const faces = this.fields.workspaceFaces(w.id, p.id, p.organizationId, FIRST_FACES)
    const { failing, lastRunAt, sharedOut } = this.fields.workspaceCounts(w.id, '')
    const rows = await this.db
      .select({
        id: w.id,
        slug: w.slug,
        name: w.name,
        colour: w.colour,
        description: w.description,
        createdAt: w.createdAt,
        createdByName: sql<
          string | null
        >`case when ${w.createdBy} is null then null else coalesce(${creator.name}, 'Someone') end`,
        counts: { ...this.builtIn(w), sharedOut, failing, lastRunAt },
        peopleCount: faces.count,
        people: faces.people,
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .leftJoin(creator, eq(creator.id, w.createdBy))
      .where(this.openWorkspaces(p, w, projectId, viewerId))
      .orderBy(asc(w.createdAt), asc(w.id))
    return rows.map(
      ({ peopleCount, people, ...row }: WorkspaceCardRow & { peopleCount: number }) => ({
        ...row,
        people: { count: peopleCount, first: readJsonArray(people) },
      }),
    )
  }

  async projectCandidates(
    projectId: string,
    viewerId: string,
    options: { seeAll: boolean },
  ): Promise<ProjectCandidateRow[]> {
    const { m, u } = this.person()
    const p = aliasedTable(this.t.projects, 'pkp')
    const rows = await this.db
      .select({
        id: u.id,
        name: u.name,
        email: u.email,
        image: u.image,
        orgRole: m.role,
        projectGrant: this.fields.roles.projectGrantOf(u.id, p.id),
        workspaces: this.grantedIn(p, u, viewerId),
      })
      .from(p)
      .innerJoin(m, eq(m.organizationId, p.organizationId))
      .innerJoin(u, eq(u.id, m.userId))
      .where(and(eq(p.id, projectId), this.namedIn(p, viewerId, options.seeAll, m, u)))
      .orderBy(asc(u.name), asc(u.id))
    return rows.map((row: ProjectCandidateRow & { workspaces: unknown }) => ({
      ...row,
      workspaces: readJsonArray<string>(row.workspaces),
    }))
  }

  async workspaceCandidates(
    workspaceId: string,
    viewerId: string,
    options: { seeAll: boolean },
  ): Promise<WorkspaceCandidateRow[]> {
    const { m, u } = this.person()
    const { p, w } = this.workspace()
    const rows = await this.db
      .select({
        id: u.id,
        name: u.name,
        email: u.email,
        image: u.image,
        orgRole: m.role,
        projectGrant: this.fields.roles.projectGrantOf(u.id, p.id),
        workspaceGrant: this.fields.roles.workspaceGrantOf(u.id, w.id),
        workspaces: this.grantedIn(p, u, viewerId),
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .innerJoin(m, eq(m.organizationId, p.organizationId))
      .innerJoin(u, eq(u.id, m.userId))
      .where(and(eq(w.id, workspaceId), this.namedIn(p, viewerId, options.seeAll, m, u)))
      .orderBy(asc(u.name), asc(u.id))
    return rows.map((row: WorkspaceCandidateRow & { workspaces: unknown }) => ({
      ...row,
      workspaces: readJsonArray<string>(row.workspaces),
    }))
  }

  async moveOrgs(projectId: string, viewerId: string): Promise<MoveOrgRow[]> {
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const p = aliasedTable(this.t.projects, 'pkp')
    return this.db
      .select({ id: o.id, slug: o.slug, name: o.name })
      .from(p)
      .innerJoin(o, ne(o.id, p.organizationId))
      .innerJoin(
        me,
        and(eq(me.organizationId, o.id), eq(me.userId, viewerId), sql`${me.role} in ${ORG_ADMINS}`),
      )
      .where(eq(p.id, projectId))
      .orderBy(asc(o.name), asc(o.id))
  }

  private person() {
    return {
      m: aliasedTable(this.t.member, 'pkm'),
      u: aliasedTable(this.t.user, 'pkn'),
    }
  }

  private workspace() {
    return {
      p: aliasedTable(this.t.projects, 'pkp'),
      w: aliasedTable(this.t.workspaces, 'pkw'),
    }
  }

  private openProjects(p: AnyTable, organizationId: string, viewerId: string): SQL {
    return and(
      eq(p.organizationId, organizationId),
      this.fields.roles.projectVisible(viewerId, { organizationId, projectId: p.id }),
    )!
  }

  private openWorkspaces(p: AnyTable, w: AnyTable, projectId: string, viewerId: string): SQL {
    return and(eq(w.projectId, projectId), this.opens(p, w, viewerId))!
  }

  private opens(p: AnyTable, w: AnyTable, viewerId: string): SQL {
    return sql`${this.fields.roles.workspaceRoleOf(viewerId, {
      organizationId: p.organizationId,
      projectId: p.id,
      workspaceId: w.id,
    })} is not null`
  }

  /** A project's workspaces the viewer opens, or those `of` names, oldest first, with the fields picked. */
  private workspacesOf(
    p: AnyTable,
    viewerId: string,
    pick: (w: AnyTable) => Record<string, unknown>,
    of: (w: AnyTable) => SQL = (w) => this.opens(p, w, viewerId),
  ): SQL {
    const w = aliasedTable(this.t.workspaces, 'pkw')
    const list = jsonArrayOf(this.dialect, pick(w), sql`${w.createdAt}, ${w.id}`)
    const subquery = sql`(select ${list} from ${aliasedFrom(w)} where ${w.projectId} = ${p.id} and ${of(w)})`
    // Wrapped once, so its columns keep their qualifiers in a select with no joins.
    return sql`${subquery}`
  }

  /** The names of the project's workspaces `u` holds a grant in, of those the viewer opens. */
  private grantedIn(p: AnyTable, u: AnyTable, viewerId: string): SQL {
    const w = aliasedTable(this.t.workspaces, 'pkg')
    const wm = aliasedTable(this.t.workspaceMembers, 'pkh')
    const names = jsonArrayOfValues(this.dialect, sql`${w.name}`, sql`${w.createdAt}, ${w.id}`)
    return sql`(select ${names} from ${aliasedFrom(wm)} inner join ${aliasedFrom(w)} on ${w.id} = ${wm.workspaceId} where ${w.projectId} = ${p.id} and ${wm.userId} = ${u.id} and ${this.opens(p, w, viewerId)})`
  }

  private builtIn(w: AnyTable) {
    const { workflows, functions } = this.fields.workspaceCounts(w.id, '')
    return { workflows, functions }
  }

  private named(
    organizationId: string,
    viewerId: string,
    seeAll: boolean,
    m: AnyTable,
    u: AnyTable,
  ): SQL {
    return and(
      eq(m.organizationId, organizationId),
      seeAll
        ? undefined
        : namedTo(viewerId, organizationId, { t: this.t, roles: this.fields.roles, m, u }),
    )!
  }

  private namedIn(
    p: AnyTable,
    viewerId: string,
    seeAll: boolean,
    m: AnyTable,
    u: AnyTable,
  ): SQL | undefined {
    if (seeAll) return undefined
    return namedTo(viewerId, p.organizationId, { t: this.t, roles: this.fields.roles, m, u })
  }
}
