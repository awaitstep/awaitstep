import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { aliasedFrom, isoText, jsonArrayOf, jsonObjectOf, nestedJson } from './json-array.js'
import type { Dialect } from './json-array.js'
import { keepsItsVersion } from './live-deployment.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface DraftTables {
  workflowVersions: AnyTable
  workflowFiles: AnyTable
  deployments: AnyTable
}

/**
 * A workflow's draft as one text: its newest version with when that was last
 * saved, and every project file with its hash. Two equal ones are the same
 * draft; any save, file write or delete makes another.
 */
export function draftStamp(
  dialect: Dialect,
  t: DraftTables,
  workflowId: SQL | string,
): SQL<string> {
  const v = aliasedTable(t.workflowVersions, 'dsv')
  const f = aliasedTable(t.workflowFiles, 'dsf')
  const files =
    dialect === 'pg'
      ? sql`string_agg(${f.path} || ':' || ${f.hash}, '|' order by ${f.path})`
      : sql`group_concat(${f.path} || ':' || ${f.hash}, '|' order by ${f.path})`
  return sql<string>`(coalesce((select ${v.id} || '@' || ${isoText(dialect, v.createdAt)} from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1), '') || '#' || coalesce((select ${files} from ${aliasedFrom(f)} where ${f.workflowId} = ${workflowId}), ''))`
}

/** The draft whole, as JSON text: `KeptDraft`. */
export function draftSnapshot(dialect: Dialect, t: DraftTables, workflowId: SQL): SQL<string> {
  const v = aliasedTable(t.workflowVersions, 'dpv')
  const f = aliasedTable(t.workflowFiles, 'dpf')
  const version = jsonObjectOf(dialect, {
    id: v.id,
    version: v.version,
    ir: v.ir,
    createdBy: v.createdBy,
    createdAt: isoText(dialect, v.createdAt),
    locked: v.locked,
  })
  const files = jsonArrayOf(
    dialect,
    {
      id: f.id,
      path: f.path,
      source: f.source,
      hash: f.hash,
      size: f.size,
      createdAt: isoText(dialect, f.createdAt),
      updatedAt: isoText(dialect, f.updatedAt),
    },
    sql`${f.path}`,
  )
  const whole = jsonObjectOf(dialect, {
    version: nestedJson(
      dialect,
      sql`(select ${version} from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1)`,
    ),
    files: nestedJson(
      dialect,
      sql`(select ${files} from ${aliasedFrom(f)} where ${f.workflowId} = ${workflowId})`,
    ),
  })
  return dialect === 'pg' ? sql<string>`(${whole})::text` : sql<string>`${whole}`
}

/** How many characters the draft's graph and files hold together. */
export function draftSize(t: DraftTables, workflowId: SQL): SQL<number> {
  const v = aliasedTable(t.workflowVersions, 'dzv')
  const f = aliasedTable(t.workflowFiles, 'dzf')
  return sql<number>`(coalesce((select length(${v.ir}) from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1), 0) + coalesce((select sum(${f.size}) from ${aliasedFrom(f)} where ${f.workflowId} = ${workflowId}), 0))`
}

/** The draft's version went out on an account, or is on its way: it is kept as it shipped. */
function draftDeployed(t: DraftTables, workflowId: SQL | string): SQL {
  const v = aliasedTable(t.workflowVersions, 'ddv')
  const d = aliasedTable(t.deployments, 'ddd')
  return sql`exists (select 1 from ${aliasedFrom(d)} where ${d.workflowId} = ${workflowId} and ${d.versionId} = (select ${v.id} from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1) and ${keepsItsVersion(d)})`
}

/** The draft's version is locked: nobody changes or deletes it. */
function draftLocked(t: DraftTables, workflowId: SQL | string): SQL {
  const v = aliasedTable(t.workflowVersions, 'dlv')
  return sql`coalesce((select ${v.locked} from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1), 0) <> 0`
}

/**
 * Putting `content` (a kept draft) in the newest version's place would change
 * a version that went out or was locked, or leave one behind that was made in
 * between. One that comes after it, such as the version a message had
 * started, is added and changes nothing that shipped.
 */
export function draftHeld(
  dialect: Dialect,
  t: DraftTables,
  workflowId: SQL | string,
  content: SQL | AnyTable,
): SQL {
  const v = aliasedTable(t.workflowVersions, 'dhv')
  const kept =
    dialect === 'pg'
      ? sql`coalesce((${content}::json->'version'->>'version')::int, 0)`
      : sql`coalesce(json_extract(${content}, '$.version.version'), 0)`
  const newer = (than: SQL) =>
    sql`(select count(*) from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} and ${v.version} ${than} ${kept})`
  return sql`((${newer(sql`>=`)} > 0 and (${draftDeployed(t, workflowId)} or ${draftLocked(t, workflowId)})) or ${newer(sql`>`)} > 1)`
}
