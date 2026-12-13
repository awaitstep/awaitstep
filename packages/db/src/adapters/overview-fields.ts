import { sql, aliasedTable, getTableName, type SQL } from 'drizzle-orm'
import { aliasedFrom, type Dialect, isoText, jsonArrayOf, jsonArrayOfValues } from './json-array.js'
import { RoleFields, type AccessTables } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** The tables the dashboard's overviews read across. */
export interface OverviewTables extends AccessTables {
  workflows: AnyTable
  workflowRuns: AnyTable
  deployments: AnyTable
  workflowVersions: AnyTable
  /** The accounts deploys went out on: what "still deployed" is read against. */
  connections: AnyTable
}

/** A run that finished badly: what "failing" and "failed" mean everywhere. */
export const FAILED_RUN_STATUSES = ['errored', 'terminated'] as const
export const TERMINAL_RUN_STATUSES = ['complete', ...FAILED_RUN_STATUSES] as const

const FAILED_LIST = sql.raw(FAILED_RUN_STATUSES.map((s) => `'${s}'`).join(', '))
const ORG_ADMINS = sql.raw(`('owner', 'admin')`)
const HOUR_MS = 60 * 60 * 1000

/** Whose view a list or count is cut to: hidden workspaces add nothing for them. */
export interface Viewer {
  userId: string
  organizationId: SQL | unknown
}

/**
 * The scalar subqueries that decorate an org, project or workspace row with
 * its counts and lists, so a scope lookup or a listing stays one statement.
 * Every table inside is aliased: drizzle only qualifies a column with its
 * table when the table is an alias, and these are correlated subqueries.
 */
export class OverviewFields {
  readonly roles: RoleFields

  constructor(
    private t: OverviewTables,
    private dialect: Dialect,
  ) {
    this.roles = new RoleFields(t)
  }

  /** The organization's members with their roles, by name. */
  members(organizationId: SQL | unknown): SQL {
    const m = aliasedTable(this.t.member, 'om')
    const u = aliasedTable(this.t.user, 'ou')
    const list = jsonArrayOf(
      this.dialect,
      { id: u.id, name: u.name, email: u.email, image: u.image, role: m.role },
      sql`${u.name}, ${u.id}`,
    )
    return sql`(select ${list} from ${aliasedFrom(m)} inner join ${aliasedFrom(u)} on ${u.id} = ${m.userId} where ${m.organizationId} = ${organizationId})`
  }

  /**
   * Who can open a workspace of the project that the viewer can open: org
   * owners and admins, the project's members, and people granted one of
   * those workspaces — with their org role, by name.
   */
  projectPeople(projectId: SQL | unknown, viewer: Viewer): SQL {
    const { u, m, from } = this.inProject(projectId, viewer)
    const list = jsonArrayOf(
      this.dialect,
      { id: u.id, name: u.name, email: u.email, image: u.image, role: m.role },
      sql`${u.name}, ${u.id}`,
    )
    return sql`(select ${list} ${from})`
  }

  /** Whether anyone but the viewer is among `projectPeople`. */
  hasOtherPeople(projectId: SQL | unknown, viewer: Viewer): SQL {
    const { u, from } = this.inProject(projectId, viewer)
    return sql`exists (select 1 ${from} and ${u.id} <> ${viewer.userId})`
  }

  private inProject(projectId: SQL | unknown, viewer: Viewer) {
    const m = aliasedTable(this.t.member, 'pm_m')
    const u = aliasedTable(this.t.user, 'pm_u')
    const wm = aliasedTable(this.t.workspaceMembers, 'pm_wm')
    const w = aliasedTable(this.t.workspaces, 'pm_w')
    const inVisibleWorkspace = sql`exists (select 1 from ${aliasedFrom(wm)} inner join ${aliasedFrom(w)} on ${w.id} = ${wm.workspaceId} where ${w.projectId} = ${projectId} and ${wm.userId} = ${u.id} and ${this.roles.workspaceRoleOf(viewer.userId, { organizationId: viewer.organizationId, projectId, workspaceId: w.id })} is not null)`
    const from = sql`from ${aliasedFrom(m)} inner join ${aliasedFrom(u)} on ${u.id} = ${m.userId} where ${m.organizationId} = ${viewer.organizationId} and (${m.role} in ${ORG_ADMINS} or ${this.roles.projectGrantOf(u.id, projectId)} is not null or ${inVisibleWorkspace})`
    return { m, u, from }
  }

  /**
   * Everyone who can open the workspace, with the rows their role comes from,
   * by name. `activity` adds when they were last active, a read of its own per
   * person: only the Members list draws it.
   */
  workspacePeople(
    workspaceId: SQL | unknown,
    projectId: SQL | unknown,
    organizationId: SQL | unknown,
    { activity = true, emailOnlyOf }: { activity?: boolean; emailOnlyOf?: string } = {},
  ): SQL {
    const m = aliasedTable(this.t.member, 'wp_m')
    const u = aliasedTable(this.t.user, 'wp_u')
    const s = aliasedTable(this.t.session, 'wp_s')
    const projectGrant = this.roles.projectGrantOf(u.id, projectId)
    const workspaceGrant = this.roles.workspaceGrantOf(u.id, workspaceId)
    const list = jsonArrayOf(
      this.dialect,
      {
        id: u.id,
        name: u.name,
        // With `emailOnlyOf`, nobody's address but that person's own is read.
        email:
          emailOnlyOf === undefined
            ? u.email
            : sql`case when ${u.id} = ${emailOnlyOf} then ${u.email} end`,
        image: u.image,
        orgRole: m.role,
        projectGrant,
        workspaceGrant,
        ...(activity && {
          lastActiveAt: sql`(select ${isoText(this.dialect, sql`max(${s.updatedAt})`)} from ${aliasedFrom(s)} where ${s.userId} = ${u.id})`,
        }),
      },
      sql`${u.name}, ${u.id}`,
    )
    return sql`(select ${list} from ${aliasedFrom(m)} inner join ${aliasedFrom(u)} on ${u.id} = ${m.userId} where ${m.organizationId} = ${organizationId} and (${m.role} in ${ORG_ADMINS} or ${projectGrant} is not null or ${workspaceGrant} is not null))`
  }

  /** The people who run the project — org owners and admins, and its own admins — the first few by name, and how many. */
  projectAdmins(
    projectId: SQL | unknown,
    organizationId: SQL | unknown,
    first: number,
  ): { count: SQL<number>; people: SQL } {
    const m = aliasedTable(this.t.member, 'pa_m')
    const u = aliasedTable(this.t.user, 'pa_u')
    const runs = sql`${m.organizationId} = ${organizationId} and (${m.role} in ${ORG_ADMINS} or ${this.roles.projectGrantOf(m.userId, projectId)} = 'admin')`
    return {
      count: sql<number>`(select count(*) from ${aliasedFrom(m)} where ${runs})`.mapWith(Number),
      people: this.firstFaces(
        sql`from ${aliasedFrom(m)} inner join ${aliasedFrom(u)} on ${u.id} = ${m.userId} where ${runs}`,
        u,
        first,
      ),
    }
  }

  /** Everyone who can open the workspace: how many, and the first few by name. */
  workspaceFaces(
    workspaceId: SQL | unknown,
    projectId: SQL | unknown,
    organizationId: SQL | unknown,
    first: number,
  ): { count: SQL<number>; people: SQL } {
    const m = aliasedTable(this.t.member, 'wf_m')
    const u = aliasedTable(this.t.user, 'wf_u')
    const inIt = sql`${m.organizationId} = ${organizationId} and (${m.role} in ${ORG_ADMINS} or ${this.roles.projectGrantOf(m.userId, projectId)} is not null or ${this.roles.workspaceGrantOf(m.userId, workspaceId)} is not null)`
    return {
      count: sql<number>`(select count(*) from ${aliasedFrom(m)} where ${inIt})`.mapWith(Number),
      people: this.firstFaces(
        sql`from ${aliasedFrom(m)} inner join ${aliasedFrom(u)} on ${u.id} = ${m.userId} where ${inIt}`,
        u,
        first,
      ),
    }
  }

  /** Who can open a workspace of the project the viewer can open: how many, and the first few by name. */
  projectFaces(
    projectId: SQL | unknown,
    viewer: Viewer,
    first: number,
  ): { count: SQL<number>; people: SQL } {
    const { u, from } = this.inProject(projectId, viewer)
    return {
      count: sql<number>`(select count(*) ${from})`.mapWith(Number),
      people: this.firstFaces(from, u, first),
    }
  }

  private firstFaces(from: SQL, u: AnyTable, first: number): SQL {
    const list = jsonArrayOf(
      this.dialect,
      { id: sql`x.id`, name: sql`x.name`, image: sql`x.image` },
      sql`x.name, x.id`,
    )
    return sql`(select ${list} from (select ${u.id} as id, ${u.name} as name, ${u.image} as image ${from} order by ${u.name}, ${u.id} limit ${sql.raw(String(first))}) x)`
  }

  projectCount(organizationId: SQL | unknown): SQL<number> {
    const p = aliasedTable(this.t.projects, 'cp')
    return sql<number>`(select count(*) from ${aliasedFrom(p)} where ${p.organizationId} = ${organizationId})`.mapWith(
      Number,
    )
  }

  memberCount(organizationId: SQL | unknown): SQL<number> {
    const m = aliasedTable(this.t.member, 'cm')
    return sql<number>`(select count(*) from ${aliasedFrom(m)} where ${m.organizationId} = ${organizationId})`.mapWith(
      Number,
    )
  }

  /** A project's workspaces as chips, oldest first; only the viewer's when one is given. */
  workspaceChips(projectId: SQL | unknown, viewer?: Viewer): SQL {
    const w = aliasedTable(this.t.workspaces, 'cw')
    const list = jsonArrayOf(
      this.dialect,
      { id: w.id, slug: w.slug, name: w.name, colour: w.colour },
      sql`${w.createdAt}, ${w.id}`,
    )
    const visible = viewer
      ? sql` and ${this.roles.workspaceRoleOf(viewer.userId, { organizationId: viewer.organizationId, projectId, workspaceId: w.id })} is not null`
      : sql``
    return sql`(select ${list} from ${aliasedFrom(w)} where ${w.projectId} = ${projectId}${visible})`
  }

  /**
   * Names of the project's workspaces locked on their own, oldest first —
   * every one, seen or not: deleting the project waits for all of them. Only
   * a project admin hears the names (in the delete reason), and project
   * admins open every workspace.
   */
  lockedWorkspaceNames(projectId: SQL | unknown): SQL {
    const w = aliasedTable(this.t.workspaces, 'lw')
    const list = jsonArrayOfValues(this.dialect, sql`${w.name}`, sql`${w.createdAt}, ${w.id}`)
    return sql`(select ${list} from ${aliasedFrom(w)} where ${w.projectId} = ${projectId} and ${w.lockedAt} is not null)`
  }

  /**
   * A lock's setter is named only while they are in the row's organization:
   * someone who left reads as "Someone", as the lock's own record says.
   * Spelled out with its table, so it binds in a statement without joins too.
   */
  inOrganization(userId: SQL | unknown, organizationId: SQL | unknown): SQL {
    const m = this.t.member
    const col = (name: string) => sql`${sql.identifier('lock_member')}.${sql.identifier(name)}`
    return sql`exists (select 1 from ${sql.identifier(getTableName(m))} ${sql.identifier('lock_member')} where ${col(m.userId.name)} = ${userId} and ${col(m.organizationId.name)} = ${organizationId})`
  }

  workspaceCount(projectId: SQL | unknown): SQL<number> {
    const w = aliasedTable(this.t.workspaces, 'nw')
    return sql<number>`(select count(*) from ${aliasedFrom(w)} where ${w.projectId} = ${projectId})`.mapWith(
      Number,
    )
  }

  /** The project's health over the workspaces the viewer can open. */
  projectHealth(projectId: SQL | unknown, viewer?: Viewer) {
    const wf = aliasedTable(this.t.workflows, 'hw')
    const r = aliasedTable(this.t.workflowRuns, 'hr')
    const hv = aliasedTable(this.t.workspaces, 'hv')
    const visible = viewer
      ? sql` and exists (select 1 from ${aliasedFrom(hv)} where ${hv.id} = ${wf.workspaceId} and ${this.roles.workspaceRoleOf(viewer.userId, { organizationId: viewer.organizationId, projectId, workspaceId: hv.id })} is not null)`
      : sql``
    const inProject = sql`${wf.projectId} = ${projectId}${visible}`
    return {
      workflows: this.countWorkflows(wf, sql`${inProject} and ${wf.kind} = 'workflow'`),
      deployed: this.countWorkflows(
        wf,
        sql`${inProject} and ${wf.kind} = 'workflow' and ${this.liveSomewhere(wf)}`,
      ),
      failing: this.countWorkflows(
        wf,
        sql`${inProject} and ${this.latestRunStatus(wf)} in (${FAILED_LIST})`,
      ),
      lastRunAt: this.lastRunAt(r, wf, inProject),
    }
  }

  /**
   * As `projectHealth`, over the whole organization: failing workflows and
   * the last run, across the workspaces the viewer can open there.
   */
  orgHealth(viewer: Viewer) {
    const wf = aliasedTable(this.t.workflows, 'ow')
    const r = aliasedTable(this.t.workflowRuns, 'orr')
    const inOrg = this.inOrg(wf, viewer)
    return {
      failing: this.countWorkflows(
        wf,
        sql`${inOrg} and ${this.latestRunStatus(wf)} in (${FAILED_LIST})`,
      ),
      lastRunAt: this.lastRunAt(r, wf, inOrg),
    }
  }

  /** Workflows live somewhere, across the organization's workspaces the viewer can open. */
  orgDeployed(viewer: Viewer): SQL<number> {
    const wf = aliasedTable(this.t.workflows, 'ow')
    return this.countWorkflows(
      wf,
      sql`${this.inOrg(wf, viewer)} and ${wf.kind} = 'workflow' and ${this.liveSomewhere(wf)}`,
    )
  }

  private inOrg(wf: AnyTable, viewer: Viewer): SQL {
    const p = aliasedTable(this.t.projects, 'op')
    return sql`${wf.projectId} in (select ${p.id} from ${aliasedFrom(p)} where ${p.organizationId} = ${viewer.organizationId}) and ${this.roles.workflowVisible(viewer.userId, wf.workspaceId)}`
  }

  /**
   * The viewer's own grants in the organization as an org card shows them:
   * the first `shown` (single workspaces, then project-wide roles, each oldest
   * first; a workspace with the role they work as there, so a project
   * member's Viewer grant still reads Editor) and how many there are in all.
   * `applies` is false for an org owner or admin, whose role covers everything.
   */
  orgGrants(viewer: Viewer, applies: SQL, shown: number) {
    const pm = aliasedTable(this.t.projectMembers, 'gpm')
    const gp = aliasedTable(this.t.projects, 'gp')
    const wm = aliasedTable(this.t.workspaceMembers, 'gwm')
    const gw = aliasedTable(this.t.workspaces, 'gw')
    const wp = aliasedTable(this.t.projects, 'gwp')
    const workspaceRole = this.roles.workspaceRoleOf(viewer.userId, {
      organizationId: viewer.organizationId,
      projectId: wp.id,
      workspaceId: gw.id,
    })
    const workspaceRows = sql`from ${aliasedFrom(wm)} inner join ${aliasedFrom(gw)} on ${gw.id} = ${wm.workspaceId} inner join ${aliasedFrom(wp)} on ${wp.id} = ${gw.projectId} where ${applies} and ${wm.userId} = ${viewer.userId} and ${wp.organizationId} = ${viewer.organizationId}`
    const projectRows = sql`from ${aliasedFrom(pm)} inner join ${aliasedFrom(gp)} on ${gp.id} = ${pm.projectId} where ${applies} and ${pm.userId} = ${viewer.userId} and ${gp.organizationId} = ${viewer.organizationId}`
    const both = sql`select ${gw.name} as gname, ${workspaceRole} as grole, 0 as gk, ${wm.createdAt} as gat ${workspaceRows} union all select ${gp.name} as gname, ${pm.role} as grole, 1 as gk, ${pm.createdAt} as gat ${projectRows} order by gk, gat, gname limit ${sql.raw(String(shown))}`
    const first = jsonArrayOf(
      this.dialect,
      {
        name: sql`og.gname`,
        role: sql`og.grole`,
        kind: sql`case og.gk when 0 then 'workspace' else 'project' end`,
      },
      sql`og.gk, og.gat, og.gname`,
    )
    return {
      first: sql`(select ${first} from (${both}) og)`,
      total:
        sql<number>`((select count(*) ${workspaceRows}) + (select count(*) ${projectRows}))`.mapWith(
          Number,
        ),
    }
  }

  /** `since` bounds the 24-hour run count; the caller computes it once per statement. */
  workspaceCounts(workspaceId: SQL | unknown, since: string) {
    const wf = aliasedTable(this.t.workflows, 'kw')
    const r = aliasedTable(this.t.workflowRuns, 'kr')
    const inWorkspace = sql`${wf.workspaceId} = ${workspaceId}`
    return {
      workflows: this.countWorkflows(wf, sql`${inWorkspace} and ${wf.kind} = 'workflow'`),
      deployed: this.countWorkflows(
        wf,
        sql`${inWorkspace} and ${wf.kind} = 'workflow' and ${this.liveSomewhere(wf)}`,
      ),
      functions: this.countWorkflows(wf, sql`${inWorkspace} and ${wf.kind} = 'script'`),
      sharedOut: this.countWorkflows(wf, sql`${inWorkspace} and ${wf.sharedAt} is not null`),
      failing: this.countWorkflows(
        wf,
        sql`${inWorkspace} and ${this.latestRunStatus(wf)} in (${FAILED_LIST})`,
      ),
      runs24h:
        sql<number>`(select count(*) from ${aliasedFrom(r)} inner join ${aliasedFrom(wf)} on ${wf.id} = ${r.workflowId} where ${inWorkspace} and ${r.createdAt} >= ${since})`.mapWith(
          Number,
        ),
      lastRunAt: this.lastRunAt(r, wf, inWorkspace),
    }
  }

  /**
   * The workspace's runs in each of the 24 hours up to `now`, oldest first:
   * how many started, and how many of those finished well or failed. Every
   * hour is present, an empty one as zeros. The window is `runs24h`'s
   * (`since` onwards), so the bars always add up to the tile's count: a run
   * exactly at `since` goes in the oldest bar, one stamped after `now` (clock
   * skew) in the newest. One pass over the day's runs.
   *
   * Give it values, not columns of the statement around it: tied to that statement's row, the day's runs
   * are read again for each of the 24 hours.
   */
  runsByHour(workspaceId: string, now: Date, workflowId?: string): SQL {
    const wf = aliasedTable(this.t.workflows, 'hw')
    // One workflow's, held to the workspace; else the whole workspace's.
    const oneWorkflow = workflowId ? sql` and ${wf.id} = ${workflowId}` : sql``
    return this.hourBars(
      now,
      (r, since) =>
        sql`${aliasedFrom(r)} inner join ${aliasedFrom(wf)} on ${wf.id} = ${r.workflowId} where ${wf.workspaceId} = ${workspaceId}${oneWorkflow} and ${r.createdAt} >= ${since}`,
    )
  }

  /**
   * `runsByHour` for one workflow on its own page, which names no workspace: the workflow says whose runs
   * they are. Only for a workflow the caller has already been let into: nothing here checks where it is.
   */
  runsByHourOfWorkflow(workflowId: string, now: Date): SQL {
    return this.hourBars(
      now,
      (r, since) =>
        sql`${aliasedFrom(r)} where ${r.workflowId} = ${workflowId} and ${r.createdAt} >= ${since}`,
    )
  }

  /** The 24 bars over the day's runs, which `from` reads (`from <runs> … where …`, the day's bound included). */
  private hourBars(now: Date, from: (r: AnyTable, since: string) => SQL): SQL {
    const r = aliasedTable(this.t.workflowRuns, 'hr')
    const until = now.toISOString()
    const since = new Date(now.getTime() - 24 * HOUR_MS).toISOString()
    const pg = this.dialect === 'pg'
    const hoursAgo = pg
      ? sql`greatest(0, least(23, floor(extract(epoch from (${until}::timestamp - day.created_at)) / 3600)))`
      : // julianday is a float day: rounded to the millisecond first, so a run
        // exactly on the hour isn't 9.999… hours back.
        sql`max(0, min(23, cast(round((julianday(${until}) - julianday(day.created_at)) * 86400000) as integer) / 3600000))`
    const day = sql`(select ${r.status} as status, ${r.createdAt} as created_at from ${from(r, since)}) day`
    const count = (status: SQL) =>
      sql`coalesce(sum(case when day.status ${status} then 1 else 0 end), 0)`
    const hours = sql.raw(
      `(with recursive h(i) as (select 0 union all select i + 1 from h where i < 23) select i from h) hrs`,
    )
    // The day's runs are counted by hour first, then the 24 hours take their count: joined straight to
    // the hours, every hour read the whole day again (24 rows read for each run).
    const counted = sql`(select ${hoursAgo} as ago, count(*) as runs, ${count(sql`= 'complete'`)} as complete, ${count(sql`in (${FAILED_LIST})`)} as failed from ${day} group by 1) c`
    const buckets = sql`(select hrs.i as i, coalesce(c.runs, 0) as runs, coalesce(c.complete, 0) as complete, coalesce(c.failed, 0) as failed from ${hours} left join ${counted} on c.ago = 23 - hrs.i) b`
    const row = sql`${sql.raw(pg ? 'json_build_object' : 'json_object')}('runs', b.runs, 'complete', b.complete, 'failed', b.failed)`
    return sql`(select ${jsonArrayOfValues(this.dialect, row, sql`b.i`)} from ${buckets})`
  }

  /**
   * The workflow is live on some account: a successful deploy not taken down,
   * on an account that still exists (`liveOnItsAccount`'s rule).
   */
  liveSomewhere(wf: AnyTable): SQL {
    const d = aliasedTable(this.t.deployments, 'ld')
    return sql`exists (select 1 from ${aliasedFrom(d)} where ${d.workflowId} = ${wf.id} and ${d.status} = 'success' and ${d.connectionId} is not null)`
  }

  /**
   * The version number of the workflow's newest live deploy, or null; it
   * outlives the version. The newest successful row on an existing account is
   * always live on it.
   */
  latestDeployedVersion(wf: AnyTable): SQL<number | null> {
    const d = aliasedTable(this.t.deployments, 'vd')
    return sql<
      number | null
    >`(select ${d.versionNumber} from ${aliasedFrom(d)} where ${d.workflowId} = ${wf.id} and ${d.status} = 'success' and ${d.connectionId} is not null order by ${d.createdAt} desc, ${d.id} desc limit 1)`
  }

  /** The status of a workflow's latest run, or null. */
  latestRunStatus(wf: AnyTable): SQL {
    const r = aliasedTable(this.t.workflowRuns, 'lr')
    return sql`(select ${r.status} from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id} order by ${r.createdAt} desc limit 1)`
  }

  private countWorkflows(wf: AnyTable, condition: SQL): SQL<number> {
    return sql<number>`(select count(*) from ${aliasedFrom(wf)} where ${condition})`.mapWith(Number)
  }

  private lastRunAt(r: AnyTable, wf: AnyTable, condition: SQL): SQL<string | null> {
    return (
      sql<
        string | null
      >`(select max(${r.createdAt}) from ${aliasedFrom(r)} inner join ${aliasedFrom(wf)} on ${wf.id} = ${r.workflowId} where ${condition})`
        // A raw subquery skips the column's decoder; pg would return its own text format.
        .mapWith(this.t.workflowRuns.createdAt)
    )
  }
}
