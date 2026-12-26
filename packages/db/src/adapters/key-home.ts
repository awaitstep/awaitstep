import { aliasedTable, getTableName, sql, type SQL } from 'drizzle-orm'
import { aliasedFrom } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

interface ScopeTables {
  apiKeyProjects: AnyTable
  apiKeyWorkspaces: AnyTable
  workspaces: AnyTable
}

/** The key's own columns as the statement names them. */
export interface KeyRef {
  id: SQL | AnyTable
  level: SQL | AnyTable
}

/**
 * An UPDATE's key columns, named with their table: Drizzle writes them bare
 * there, and a bare `id` inside a subquery would bind to the subquery's own table.
 */
export function updatedKey(table: AnyTable): KeyRef & { organizationId: SQL; createdBy: SQL } {
  const name = sql.identifier(getTableName(table))
  return {
    id: sql`${name}."id"`,
    level: sql`${name}."level"`,
    organizationId: sql`${name}."organization_id"`,
    createdBy: sql`${name}."created_by"`,
  }
}

/**
 * A key's home place, read off its scope set: a single-project key sits at
 * that project, a single-workspace key at that workspace, and a multi-scope
 * key one level up (its projectId/workspaceId null, a multi-workspace key
 * named by its common project). `alias` keeps the subqueries' names apart
 * from the statement's own.
 */
export function keyHomePlace(
  t: ScopeTables,
  k: KeyRef,
  alias: string,
): { projectId: SQL<string | null>; workspaceId: SQL<string | null> } {
  const akp = aliasedTable(t.apiKeyProjects, `${alias}pr`)
  const akw = aliasedTable(t.apiKeyWorkspaces, `${alias}ws`)
  const akwp = aliasedTable(t.apiKeyWorkspaces, `${alias}wp`)
  const nw = aliasedTable(t.workspaces, `${alias}w2`)
  const projectCount = sql`(select count(*) from ${aliasedFrom(akp)} where ${akp.keyId} = ${k.id})`
  const workspaceCount = sql`(select count(*) from ${aliasedFrom(akw)} where ${akw.keyId} = ${k.id})`
  return {
    workspaceId: sql<
      string | null
    >`(case when ${k.level} = 'workspace' and ${workspaceCount} = 1 then (select ${akw.workspaceId} from ${aliasedFrom(akw)} where ${akw.keyId} = ${k.id} limit 1) else null end)`,
    projectId: sql<
      string | null
    >`(case when ${k.level} = 'project' and ${projectCount} = 1 then (select ${akp.projectId} from ${aliasedFrom(akp)} where ${akp.keyId} = ${k.id} limit 1) when ${k.level} = 'workspace' then (select ${nw.projectId} from ${aliasedFrom(akwp)} inner join ${aliasedFrom(nw)} on ${nw.id} = ${akwp.workspaceId} where ${akwp.keyId} = ${k.id} limit 1) else null end)`,
  }
}
