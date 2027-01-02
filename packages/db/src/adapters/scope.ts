import {
  and,
  asc,
  eq,
  getTableColumns,
  isNotNull,
  aliasedTable,
  sql,
  type Column,
  type SQL,
} from 'drizzle-orm'
import type {
  GrantRows,
  KeyProjectHold,
  KeyWorkspaceRef,
  MemberRole,
  OrgListing,
  OrgGrants,
  ProjectAccess,
  ProjectRef,
  ScopeRows,
  ScopeSlugs,
  WorkflowAccess,
  WorkflowInProjectAccess,
  WorkflowScope,
  WorkspaceAccess,
  WorkspaceIds,
  WorkspaceInProjectRef,
  WorkspaceRef,
} from '../types.js'
import { idList, readJsonArray, type Dialect } from './json-array.js'
import { OverviewFields, type OverviewTables } from './overview-fields.js'

/**
 * Resolves what a dashboard URL or a query parameter names — an organization,
 * a project, a workspace, a workflow — together with the caller's membership
 * rows, in one statement each. A missing row and a row the caller may not
 * open both come back as null, so nothing above here can tell them apart.
 */

/** The grants an org card on /dashboard names before "+N more". */
const ORG_CARD_GRANTS = 2
export class ScopeAdapter {
  private fields: OverviewFields

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: OverviewTables,
    private dialect: Dialect,
  ) {
    this.fields = new OverviewFields(t, dialect)
  }

  /** The organization, by id or slug, if the caller is a member. */
  async getOrganizationIfMember(
    userId: string,
    ref: { id: string } | { slug: string },
  ): Promise<({ id: string; slug: string; name: string } & MemberRole) | null> {
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const rows = await this.db
      .select({ id: o.id, slug: o.slug, name: o.name, role: me.role })
      .from(o)
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .where('id' in ref ? eq(o.id, ref.id) : eq(o.slug, ref.slug))
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * The project, by id or slugs, if the caller can open it — and, when
   * `workspace` is given, that workspace (as the dashboard names it) if it is
   * the project's and the caller can open it, or null for the whole thing.
   */
  async getProjectIfMember(
    userId: string,
    ref: ProjectRef,
    workspace?: WorkspaceInProjectRef,
  ): Promise<ProjectAccess | null> {
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const p = aliasedTable(this.t.projects, 'p')
    const w = aliasedTable(this.t.workspaces, 'w')
    const pm = aliasedTable(this.t.projectMembers, 'mpm')
    const wm = aliasedTable(this.t.workspaceMembers, 'mwm')
    const roles = this.fields.roles
    const rows = await this.db
      .select({
        project: { id: p.id, organizationId: p.organizationId, name: p.name, slug: p.slug },
        workspaceId: w.id,
        workspaceSlug: w.slug,
        workspaceName: w.name,
        workspaceColour: w.colour,
        orgRole: me.role,
        projectGrant: pm.role,
        workspaceGrant: wm.role,
      })
      .from(p)
      .innerJoin(o, eq(o.id, p.organizationId))
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .leftJoin(
        w,
        and(
          eq(w.projectId, p.id),
          workspace === undefined
            ? eq(w.id, '')
            : 'id' in workspace
              ? eq(w.id, workspace.id)
              : eq(w.slug, workspace.slug),
          isNotNull(
            roles.workspaceRoleOf(userId, {
              organizationId: o.id,
              projectId: p.id,
              workspaceId: w.id,
            }),
          ),
        ),
      )
      .leftJoin(pm, and(eq(pm.projectId, p.id), eq(pm.userId, userId)))
      .leftJoin(wm, and(eq(wm.workspaceId, w.id), eq(wm.userId, userId)))
      .where(
        and(
          'id' in ref ? eq(p.id, ref.id) : and(eq(o.slug, ref.org), eq(p.slug, ref.slug)),
          roles.projectVisible(userId, { organizationId: o.id, projectId: p.id }),
        ),
      )
      .limit(1)
    const row = rows[0]
    if (!row) return null
    if (workspace !== undefined && row.workspaceId === null) return null
    return {
      project: row.project,
      workspace:
        row.workspaceId === null
          ? null
          : {
              id: row.workspaceId,
              slug: row.workspaceSlug,
              name: row.workspaceName,
              colour: row.workspaceColour,
            },
      orgRole: row.orgRole,
      projectGrant: row.projectGrant,
      workspaceGrant: row.workspaceGrant,
    }
  }

  /**
   * A workspace's ids, by id or by slugs, if the caller can open it. A
   * workspace key names one by its slug alone: it is found among the key's own
   * workspaces (`among`), which share one project, so the slug names one.
   */
  async getWorkspaceIfMember(
    userId: string,
    ref: WorkspaceRef | KeyWorkspaceRef,
  ): Promise<WorkspaceAccess | null> {
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const p = aliasedTable(this.t.projects, 'p')
    const w = aliasedTable(this.t.workspaces, 'w')
    const pm = aliasedTable(this.t.projectMembers, 'mpm')
    const wm = aliasedTable(this.t.workspaceMembers, 'mwm')
    const rows = await this.db
      .select({
        workspaceId: w.id,
        projectId: p.id,
        organizationId: p.organizationId,
        workspaceName: w.name,
        projectName: p.name,
        orgRole: me.role,
        projectGrant: pm.role,
        workspaceGrant: wm.role,
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .innerJoin(o, eq(o.id, p.organizationId))
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .leftJoin(pm, and(eq(pm.projectId, p.id), eq(pm.userId, userId)))
      .leftJoin(wm, and(eq(wm.workspaceId, w.id), eq(wm.userId, userId)))
      .where(
        and(
          'id' in ref
            ? eq(w.id, ref.id)
            : 'among' in ref
              ? and(eq(w.slug, ref.slug), sql`${w.id} in ${idList(this.dialect, [...ref.among])}`)
              : and(eq(o.slug, ref.org), eq(p.slug, ref.project), eq(w.slug, ref.workspace)),
          isNotNull(this.fields.roles.workspaceRole(me.role, pm.role, wm.role)),
        ),
      )
      // Only a key's set could hold two of one slug, were it ever to span projects: the same one each time.
      .orderBy(asc(w.id))
      .limit(1)
    return rows[0] ?? null
  }

  /** A workspace's ids within a project (no visibility: for a key's project pin check). */
  async getWorkspaceInProject(
    projectId: string,
    ref: WorkspaceInProjectRef,
  ): Promise<WorkspaceIds | null> {
    const p = aliasedTable(this.t.projects, 'p')
    const w = aliasedTable(this.t.workspaces, 'w')
    const rows = await this.db
      .select({ workspaceId: w.id, projectId: p.id, organizationId: p.organizationId })
      .from(w)
      .innerJoin(p, eq(p.id, w.projectId))
      .where(and(eq(w.projectId, projectId), 'id' in ref ? eq(w.id, ref.id) : eq(w.slug, ref.slug)))
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * The columns a request holds of its workflow: everything but the variables,
   * the trigger code, the dependencies, the legacy deploy config and the
   * answer on older names, which only its own read takes.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- an aliased table of either dialect
  private workflowScope(wf: any) {
    const {
      envVars: _envVars,
      triggerCode: _triggerCode,
      dependencies: _dependencies,
      deployConfig: _deployConfig,
      olderNamesKeptAt: _olderNamesKeptAt,
      ...scope
    } = getTableColumns(wf) as Record<string, Column>
    return scope
  }

  /** The workflow with the caller's rows in its workspace, if they can open that workspace. */
  async getWorkflowForUser(userId: string, workflowId: string): Promise<WorkflowAccess | null> {
    const wf = aliasedTable(this.t.workflows, 'wf')
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const p = aliasedTable(this.t.projects, 'p')
    const w = aliasedTable(this.t.workspaces, 'w')
    const pm = aliasedTable(this.t.projectMembers, 'mpm')
    const wm = aliasedTable(this.t.workspaceMembers, 'mwm')
    const rows = await this.db
      .select({
        workflow: this.workflowScope(wf),
        organizationId: p.organizationId,
        orgRole: me.role,
        projectGrant: pm.role,
        workspaceGrant: wm.role,
      })
      .from(wf)
      .innerJoin(w, eq(w.id, wf.workspaceId))
      .innerJoin(p, eq(p.id, w.projectId))
      .innerJoin(o, eq(o.id, p.organizationId))
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .leftJoin(pm, and(eq(pm.projectId, p.id), eq(pm.userId, userId)))
      .leftJoin(wm, and(eq(wm.workspaceId, w.id), eq(wm.userId, userId)))
      .where(
        and(
          eq(wf.id, workflowId),
          isNotNull(this.fields.roles.workspaceRole(me.role, pm.role, wm.role)),
        ),
      )
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      workflow: row.workflow as WorkflowScope,
      organizationId: row.organizationId,
      orgRole: row.orgRole,
      projectGrant: row.projectGrant,
      workspaceGrant: row.workspaceGrant,
    }
  }

  /**
   * The workflow inside the project a request names, in one statement: what
   * {@link getProjectIfMember} and {@link getWorkflowForUser} check, together.
   * The named workspace (`nw`) is joined as the project read joins it; the
   * roles are the caller's in the workflow's own workspace. A project key
   * holds the read to its own projects (`heldTo.projectIds`) and, when it
   * named the project by id and by slug, to a project with that slug.
   */
  async getWorkflowInProject(
    userId: string,
    workflowId: string,
    ref: ProjectRef,
    workspace?: WorkspaceInProjectRef,
    heldTo?: KeyProjectHold,
  ): Promise<WorkflowInProjectAccess | null> {
    return this.workflowWithin(userId, workflowId, workspace, ({ o, p }) => [
      'id' in ref ? eq(p.id, ref.id) : and(eq(o.slug, ref.org), eq(p.slug, ref.slug)),
      heldTo ? sql`${p.id} in ${idList(this.dialect, [...heldTo.projectIds])}` : undefined,
      heldTo?.slug === undefined ? undefined : eq(p.slug, heldTo.slug),
    ])
  }

  /**
   * The workflow a workspace key asks for, in one statement: the workflow and
   * the workspace the key addresses (`named`, by id or by slug) are both among
   * the key's workspaces and in one project, and its creator can open both.
   * The roles are the creator's in the workflow's own workspace.
   */
  async getWorkflowForWorkspaceKey(
    userId: string,
    workflowId: string,
    workspaceIds: readonly string[],
    named: WorkspaceInProjectRef,
  ): Promise<WorkflowInProjectAccess | null> {
    return this.workflowWithin(userId, workflowId, named, ({ wf, nw }) => [
      sql`${wf.workspaceId} in ${idList(this.dialect, [...workspaceIds])}`,
      sql`${nw.id} in ${idList(this.dialect, [...workspaceIds])}`,
    ])
  }

  /** A workflow the caller can open, with its project and a named workspace of that project; `held` adds what the request holds it to. */
  private async workflowWithin(
    userId: string,
    workflowId: string,
    workspace: WorkspaceInProjectRef | undefined,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- aliased tables of either dialect
    held: (at: { o: any; p: any; wf: any; nw: any }) => (SQL | undefined)[],
  ): Promise<WorkflowInProjectAccess | null> {
    const wf = aliasedTable(this.t.workflows, 'wf')
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const p = aliasedTable(this.t.projects, 'p')
    const w = aliasedTable(this.t.workspaces, 'w')
    const nw = aliasedTable(this.t.workspaces, 'nw')
    const pm = aliasedTable(this.t.projectMembers, 'mpm')
    const wm = aliasedTable(this.t.workspaceMembers, 'mwm')
    const roles = this.fields.roles
    const rows = await this.db
      .select({
        workflow: this.workflowScope(wf),
        projectId: p.id,
        organizationId: p.organizationId,
        projectName: p.name,
        namedId: nw.id,
        namedSlug: nw.slug,
        namedName: nw.name,
        namedColour: nw.colour,
        orgRole: me.role,
        projectGrant: pm.role,
        workspaceGrant: wm.role,
      })
      .from(wf)
      .innerJoin(w, eq(w.id, wf.workspaceId))
      .innerJoin(p, eq(p.id, w.projectId))
      .innerJoin(o, eq(o.id, p.organizationId))
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .leftJoin(
        nw,
        and(
          eq(nw.projectId, p.id),
          workspace === undefined
            ? eq(nw.id, '')
            : 'id' in workspace
              ? eq(nw.id, workspace.id)
              : eq(nw.slug, workspace.slug),
          isNotNull(
            roles.workspaceRoleOf(userId, {
              organizationId: o.id,
              projectId: p.id,
              workspaceId: nw.id,
            }),
          ),
        ),
      )
      .leftJoin(pm, and(eq(pm.projectId, p.id), eq(pm.userId, userId)))
      .leftJoin(wm, and(eq(wm.workspaceId, w.id), eq(wm.userId, userId)))
      .where(
        and(
          eq(wf.id, workflowId),
          ...held({ o, p, wf, nw }),
          roles.projectVisible(userId, { organizationId: o.id, projectId: p.id }),
          isNotNull(roles.workspaceRole(me.role, pm.role, wm.role)),
        ),
      )
      .limit(1)
    const row = rows[0]
    if (!row) return null
    if (workspace !== undefined && row.namedId === null) return null
    return {
      workflow: row.workflow as WorkflowScope,
      organizationId: row.organizationId,
      project: { id: row.projectId, organizationId: row.organizationId, name: row.projectName },
      named:
        row.namedId === null
          ? null
          : {
              id: row.namedId,
              slug: row.namedSlug,
              name: row.namedName,
              colour: row.namedColour,
            },
      orgRole: row.orgRole,
      projectGrant: row.projectGrant,
      workspaceGrant: row.workspaceGrant,
    }
  }

  /** The caller's organizations with their counts, their first grants and health, by name. */
  async listOrganizationsForMember(userId: string): Promise<OrgListing[]> {
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const viewer = { userId, organizationId: o.id }
    const grants = this.fields.orgGrants(
      viewer,
      sql`${me.role} not in ('owner', 'admin')`,
      ORG_CARD_GRANTS,
    )
    const rows = await this.db
      .select({
        id: o.id,
        slug: o.slug,
        name: o.name,
        logo: o.logo,
        createdAt: o.createdAt,
        viewerRole: me.role,
        projectCount: this.fields.roles.visibleProjectCount(userId, o.id),
        memberCount: this.fields.memberCount(o.id),
        firstGrants: grants.first,
        grantCount: grants.total,
        health: this.fields.orgHealth(viewer),
      })
      .from(o)
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .orderBy(asc(o.name), asc(o.id))
    return rows.map(
      ({
        firstGrants,
        grantCount,
        ...row
      }: Omit<OrgListing, 'grants'> & { firstGrants: unknown; grantCount: number }) => ({
        ...row,
        grants: {
          first: readJsonArray<OrgGrants['first'][number]>(firstGrants),
          more: Math.max(0, grantCount - ORG_CARD_GRANTS),
        },
      }),
    )
  }

  /**
   * The levels a URL names: their names, locks, and the rows the caller's
   * roles come from. One statement; the project and workspace joins are left
   * joins on the slug asked for and on the caller being able to open it, so a
   * slug that matches nothing and one that is hidden both come back null.
   */
  async getScopeBySlugs(userId: string, slugs: ScopeSlugs): Promise<ScopeRows | null> {
    const o = aliasedTable(this.t.organization, 'o')
    const me = aliasedTable(this.t.member, 'me')
    const p = aliasedTable(this.t.projects, 'p')
    const w = aliasedTable(this.t.workspaces, 'w')
    const pm = aliasedTable(this.t.projectMembers, 'mpm')
    const wm = aliasedTable(this.t.workspaceMembers, 'mwm')
    const projectLocker = aliasedTable(this.t.user, 'project_locker')
    const workspaceLocker = aliasedTable(this.t.user, 'workspace_locker')
    const roles = this.fields.roles

    const rows = await this.db
      .select({
        org: { id: o.id, slug: o.slug, name: o.name, logo: o.logo },
        viewerRole: me.role,
        projectCount: roles.visibleProjectCount(userId, o.id),
        project: {
          id: p.id,
          organizationId: p.organizationId,
          slug: p.slug,
          name: p.name,
          lockedBy: p.lockedBy,
          lockedAt: p.lockedAt,
        },
        projectLockedByName: projectLocker.name,
        projectLockedWorkspaces: this.fields.lockedWorkspaceNames(p.id),
        projectGrant: pm.role,
        workspace: {
          id: w.id,
          projectId: w.projectId,
          slug: w.slug,
          name: w.name,
          colour: w.colour,
          lockedBy: w.lockedBy,
          lockedAt: w.lockedAt,
        },
        workspaceLockedByName: workspaceLocker.name,
        workspaceGrant: wm.role,
        siblings: this.fields.workspaceCount(p.id),
      })
      .from(o)
      .innerJoin(me, and(eq(me.organizationId, o.id), eq(me.userId, userId)))
      .leftJoin(
        p,
        and(
          eq(p.organizationId, o.id),
          eq(p.slug, slugs.project ?? ''),
          roles.projectVisible(userId, { organizationId: o.id, projectId: p.id }),
        ),
      )
      .leftJoin(
        w,
        and(
          eq(w.projectId, p.id),
          eq(w.slug, slugs.workspace ?? ''),
          isNotNull(
            roles.workspaceRoleOf(userId, {
              organizationId: o.id,
              projectId: p.id,
              workspaceId: w.id,
            }),
          ),
        ),
      )
      .leftJoin(pm, and(eq(pm.projectId, p.id), eq(pm.userId, userId)))
      .leftJoin(wm, and(eq(wm.workspaceId, w.id), eq(wm.userId, userId)))
      .leftJoin(
        projectLocker,
        and(eq(projectLocker.id, p.lockedBy), this.fields.inOrganization(projectLocker.id, o.id)),
      )
      .leftJoin(
        workspaceLocker,
        and(
          eq(workspaceLocker.id, w.lockedBy),
          this.fields.inOrganization(workspaceLocker.id, o.id),
        ),
      )
      .where(eq(o.slug, slugs.org))
      .limit(1)
    const row = rows[0]
    if (!row) return null

    const viewerRows: GrantRows = {
      orgRole: row.viewerRole,
      projectGrant: row.projectGrant,
      workspaceGrant: row.workspaceGrant,
    }
    const project =
      slugs.project !== undefined && row.project
        ? {
            ...row.project,
            lockedByName: row.projectLockedByName,
            lockedWorkspaces: readJsonArray<string>(row.projectLockedWorkspaces),
            viewer: viewerRows,
          }
        : null
    const workspace =
      project && slugs.workspace !== undefined && row.workspace
        ? {
            ...row.workspace,
            lockedByName: row.workspaceLockedByName,
            projectName: project.name,
            projectLockedAt: project.lockedAt,
            siblings: row.siblings,
            viewer: viewerRows,
          }
        : null
    return {
      org: {
        ...row.org,
        viewerRole: row.viewerRole,
        projectCount: row.projectCount,
      },
      project,
      workspace,
    }
  }
}
