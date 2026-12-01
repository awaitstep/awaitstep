import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { aliasedFrom } from './json-array.js'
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
