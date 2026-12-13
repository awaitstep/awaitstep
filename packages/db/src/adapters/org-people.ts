import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import type { OrgMemberPlace } from '../types.js'
import { aliasedFrom, jsonArrayOf, readJsonArray, type Dialect } from './json-array.js'
import type { AccessTables, RoleFields } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const ORG_ADMINS = sql.raw(`('owner', 'admin')`)

/**
 * Whether the viewer may be told about the person on `m` (a member row of the
 * organization) and `u` (their user row): someone they share a place with. An
 * org owner or admin is in every place, so they are named to whoever has one;
 * anyone else only through a project or workspace the viewer can open.
 */
export function namedTo(
  viewerId: string,
  organizationId: SQL | unknown,
  { t, roles, m, u }: { t: AccessTables; roles: RoleFields; m: AnyTable; u: AnyTable },
): SQL {
  const sp = aliasedTable(t.projects, 'lsp')
  const spm = aliasedTable(t.projectMembers, 'lspm')
  const sw = aliasedTable(t.workspaces, 'lsw')
  const swm = aliasedTable(t.workspaceMembers, 'lswm')
  const vp = aliasedTable(t.projects, 'lvp')
  const sharesProject = sql`exists (select 1 from ${aliasedFrom(spm)} inner join ${aliasedFrom(sp)} on ${sp.id} = ${spm.projectId} where ${spm.userId} = ${u.id} and ${sp.organizationId} = ${m.organizationId} and ${roles.projectVisible(viewerId, { organizationId: sp.organizationId, projectId: sp.id })})`
  const sharesWorkspace = sql`exists (select 1 from ${aliasedFrom(swm)} inner join ${aliasedFrom(sw)} on ${sw.id} = ${swm.workspaceId} inner join ${aliasedFrom(sp)} on ${sp.id} = ${sw.projectId} where ${swm.userId} = ${u.id} and ${sp.organizationId} = ${m.organizationId} and ${roles.workspaceRoleOf(viewerId, { organizationId: sp.organizationId, projectId: sp.id, workspaceId: sw.id })} is not null)`
  const viewerHasPlace = sql`exists (select 1 from ${aliasedFrom(vp)} where ${vp.organizationId} = ${organizationId} and ${roles.projectVisible(viewerId, { organizationId: vp.organizationId, projectId: vp.id })})`
  return sql`((${m.role} in ${ORG_ADMINS} and ${viewerHasPlace}) or ${u.id} = ${viewerId} or ${sharesProject} or ${sharesWorkspace})`
}

/**
 * Where the person on `m` and `u` can work in the organization, as JSON: their
 * project-wide roles, then their roles in single workspaces; only places the
 * viewer can open.
 */
export function memberPlaces(
  viewerId: string,
  {
    t,
    roles,
    dialect,
    m,
    u,
  }: { t: AccessTables; roles: RoleFields; dialect: Dialect; m: AnyTable; u: AnyTable },
): SQL {
  const pm = aliasedTable(t.projectMembers, 'lpm')
  const wide = aliasedTable(t.projectMembers, 'lwide')
  const wm = aliasedTable(t.workspaceMembers, 'lwm')
  const p = aliasedTable(t.projects, 'lp')
  const w = aliasedTable(t.workspaces, 'lw')
  const cw = aliasedTable(t.workspaces, 'lcw')
  const viewerOpens = (workspaceId: unknown) =>
    sql`${roles.workspaceRoleOf(viewerId, { organizationId: p.organizationId, projectId: p.id, workspaceId })} is not null`
  const workspaceCount = sql`(select count(*) from ${aliasedFrom(cw)} where ${cw.projectId} = ${p.id} and ${viewerOpens(cw.id)})`
  const visible = roles.projectVisible(viewerId, {
    organizationId: p.organizationId,
    projectId: p.id,
  })
  const noProjectRow = sql`not exists (select 1 from ${aliasedFrom(wide)} where ${wide.projectId} = ${p.id} and ${wide.userId} = ${u.id})`
  // Project-wide rows, then workspace rows, as one list; `json_object`'s
  // keys are what OrgMemberPlace reads.
  const projectPlaces = sql`select ${p.id} as project_id, ${p.name} as project_name, ${workspaceCount} as workspace_count, null as workspace_id, null as workspace_name, ${pm.role} as role, ${p.name} as sort_name, '' as sort_workspace from ${aliasedFrom(pm)} inner join ${aliasedFrom(p)} on ${p.id} = ${pm.projectId} where ${pm.userId} = ${u.id} and ${p.organizationId} = ${m.organizationId} and ${visible}`
  const workspacePlaces = sql`select ${p.id}, ${p.name}, ${workspaceCount}, ${w.id}, ${w.name}, ${wm.role}, ${p.name}, ${w.name} from ${aliasedFrom(wm)} inner join ${aliasedFrom(w)} on ${w.id} = ${wm.workspaceId} inner join ${aliasedFrom(p)} on ${p.id} = ${w.projectId} where ${wm.userId} = ${u.id} and ${p.organizationId} = ${m.organizationId} and ${viewerOpens(w.id)} and ${noProjectRow}`
  const place = jsonArrayOf(
    dialect,
    {
      projectId: sql.raw('pl.project_id'),
      projectName: sql.raw('pl.project_name'),
      workspaceCount: sql.raw('pl.workspace_count'),
      workspaceId: sql.raw('pl.workspace_id'),
      workspaceName: sql.raw('pl.workspace_name'),
      role: sql.raw('pl.role'),
    },
    sql.raw('pl.sort_name, pl.sort_workspace'),
  )
  return sql`(select ${place} from (${projectPlaces} union all ${workspacePlaces}) as pl)`
}

export function readMemberPlaces(value: unknown): OrgMemberPlace[] {
  return readJsonArray<OrgMemberPlace>(value).map((place) => ({
    ...place,
    workspaceCount: Number(place.workspaceCount),
  }))
}

/**
 * The person on `u`'s grants in the workspaces of project `p` that the viewer
 * can open: the list as JSON, and whether there is any. A grant in a hidden
 * workspace is left out, so a page never names one.
 */
export function projectGrants(
  viewerId: string,
  {
    t,
    roles,
    dialect,
    p,
    u,
  }: { t: AccessTables; roles: RoleFields; dialect: Dialect; p: AnyTable; u: AnyTable },
): { list: SQL; any: SQL } {
  const wm = aliasedTable(t.workspaceMembers, 'jwm')
  const w = aliasedTable(t.workspaces, 'jw')
  const visible = roles.workspaceRoleOf(viewerId, {
    organizationId: p.organizationId,
    projectId: p.id,
    workspaceId: w.id,
  })
  const chips = jsonArrayOf(
    dialect,
    { id: w.id, slug: w.slug, name: w.name, colour: w.colour, role: wm.role },
    sql`${w.createdAt}, ${w.id}`,
  )
  const from = sql`from ${aliasedFrom(wm)} inner join ${aliasedFrom(w)} on ${w.id} = ${wm.workspaceId} where ${w.projectId} = ${p.id} and ${wm.userId} = ${u.id} and ${visible} is not null`
  return { list: sql`(select ${chips} ${from})`, any: sql`exists (select 1 ${from})` }
}
