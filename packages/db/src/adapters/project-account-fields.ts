import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { isProjectsAccount, sqlTrue, type ReachTables } from './connection-reach.js'
import { aliasedFrom, isoText, jsonArrayOfValues, type Dialect } from './json-array.js'
import type { RoleFields } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface ProjectAccountTables extends ReachTables {
  workspaceConnections: AnyTable
  workspaces: AnyTable
  workflows: AnyTable
  deployments: AnyTable
  user: AnyTable
  notifications: AnyTable
}

/** What a project's account reads share: which are its own, its default, a workspace's. */
export class ProjectAccountFields {
  constructor(
    private t: ProjectAccountTables,
    private dialect: Dialect,
    private roles?: RoleFields,
  ) {}

  yes(): SQL {
    return sqlTrue(this.dialect)
  }

  /** `c` is one of the project's accounts, in the project's organization. */
  usable(c: AnyTable, p: AnyTable): SQL {
    return sql`(${c.organizationId} = ${p.organizationId} and ${isProjectsAccount(this.dialect, this.t, c, p.id)})`
  }

  /** The project's default account, while it is still one of its accounts: an id or null. */
  defaultOf(p: AnyTable): SQL {
    const pc = aliasedTable(this.t.projectConnections, 'pdf')
    const c = aliasedTable(this.t.connections, 'pdc')
    return sql`(select ${pc.connectionId} from ${aliasedFrom(pc)} inner join ${aliasedFrom(c)} on ${c.id} = ${pc.connectionId} where ${pc.projectId} = ${p.id} and ${pc.isDefault} = ${this.yes()} and ${this.usable(c, p)})`
  }

  /** The workspace's own account, while it is one of the project's: an id or null. */
  overrideOf(workspaceId: SQL | unknown, p: AnyTable): SQL {
    const wc = aliasedTable(this.t.workspaceConnections, 'pwo')
    const c = aliasedTable(this.t.connections, 'pwc')
    return sql`(select ${wc.connectionId} from ${aliasedFrom(wc)} inner join ${aliasedFrom(c)} on ${c.id} = ${wc.connectionId} where ${wc.workspaceId} = ${workspaceId} and ${this.usable(c, p)})`
  }

  /** Whether the reader may open the workspace; everyone when no reader is named. */
  workspaceVisible(viewer: string | undefined, w: AnyTable, p: AnyTable): SQL {
    if (!viewer || !this.roles) return sql`1 = 1`
    return sql`${this.roles.workspaceRoleOf(viewer, { organizationId: p.organizationId, projectId: p.id, workspaceId: w.id })} is not null`
  }

  scopeOf(c: AnyTable): SQL<'shared' | 'project'> {
    return sql`(case when ${c.projectId} is null then 'shared' else 'project' end)`
  }

  creatorName(c: AnyTable): SQL<string | null> {
    const u = aliasedTable(this.t.user, 'pau')
    return sql`(select ${u.name} from ${aliasedFrom(u)} where ${u.id} = ${c.createdBy})`
  }

  /**
   * The project's successful deployments with account `c`: how many, the last,
   * and the workspaces they came from — counted, like named, only from the
   * workspaces the reader can open (security review L3).
   */
  usageOf(c: AnyTable, p: AnyTable, viewer: string | undefined) {
    const d = aliasedTable(this.t.deployments, 'pud')
    const wf = aliasedTable(this.t.workflows, 'puwf')
    const w = aliasedTable(this.t.workspaces, 'puw')
    const deployed = sql`from ${aliasedFrom(d)} inner join ${aliasedFrom(wf)} on ${wf.id} = ${d.workflowId} inner join ${aliasedFrom(w)} on ${w.id} = ${wf.workspaceId} where ${d.connectionId} = ${c.id} and ${wf.projectId} = ${p.id} and ${d.status} = 'success' and ${this.workspaceVisible(viewer, w, p)}`
    return {
      count: sql<number>`(select count(*) ${deployed})`,
      lastAt: isoText(this.dialect, sql`(select max(${d.createdAt}) ${deployed})`),
      from: sql`(select ${jsonArrayOfValues(this.dialect, sql`names.name`, sql`names.name`)} from (select distinct ${w.name} as name ${deployed}) as names)`,
    }
  }

  /** Where workspace `w` deploys: its own account, the project's default, or nowhere. */
  workspaceAccount(w: AnyTable, p: AnyTable) {
    const c = aliasedTable(this.t.connections, 'pwa')
    const override = this.overrideOf(w.id, p)
    const fallback = this.defaultOf(p)
    const chosen = sql<string | null>`coalesce(${override}, ${fallback})`
    return {
      connectionId: chosen,
      connectionName: sql<
        string | null
      >`(select ${c.name} from ${aliasedFrom(c)} where ${c.id} = ${chosen})`,
      source: sql<
        'override' | 'default' | 'none'
      >`(case when ${override} is not null then 'override' when ${fallback} is not null then 'default' else 'none' end)`,
    }
  }

  /** The workspace's last successful deployment, with any account. */
  workspaceLastDeployAt(w: AnyTable): SQL<string> {
    const d = aliasedTable(this.t.deployments, 'pwd')
    const wf = aliasedTable(this.t.workflows, 'pwwf')
    return isoText(
      this.dialect,
      sql`(select max(${d.createdAt}) from ${aliasedFrom(d)} inner join ${aliasedFrom(wf)} on ${wf.id} = ${d.workflowId} where ${wf.workspaceId} = ${w.id} and ${d.status} = 'success')`,
    )
  }
}
