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
  const files = joined(dialect, sql`${f.path} || ':' || ${f.hash}`, sql`${f.path}`)
  return sql<string>`(coalesce((select ${v.id} || '@' || ${isoText(dialect, v.createdAt)} from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1), '') || '#' || coalesce((select ${files} from ${aliasedFrom(f)} where ${f.workflowId} = ${workflowId}), ''))`
}

export interface ShippedTables extends DraftTables {
  workflows: AnyTable
  deploymentConfigs: AnyTable
  libraryItems: AnyTable
  libraryItemFiles: AnyTable
  libraryVersions: AnyTable
  libraryUsages: AnyTable
}

/**
 * All a deploy, a test or a run of the workflow takes along, as one text: its
 * draft, its own record (variables, trigger code, dependencies), its settings
 * per account, and what was last published in its project's Library when it
 * uses that.
 */
export function shippedStamp(dialect: Dialect, t: ShippedTables, workflowId: SQL | string): SQL {
  const w = aliasedTable(t.workflows, 'ssw')
  const c = aliasedTable(t.deploymentConfigs, 'ssc')
  const u = aliasedTable(t.libraryUsages, 'ssu')
  const i = aliasedTable(t.libraryItems, 'ssi')
  const v = aliasedTable(t.libraryVersions, 'ssv')
  const settings = joined(
    dialect,
    sql`${c.connectionId} || ':' || ${isoText(dialect, c.updatedAt)}`,
    sql`${c.connectionId}`,
  )
  const published = isoText(dialect, sql`max(${v.publishedAt})`)
  return sql`(${draftStamp(dialect, t, workflowId)} || '#' || coalesce((select ${isoText(dialect, w.updatedAt)} || '#' || coalesce((select ${settings} from ${aliasedFrom(c)} where ${c.workflowId} = ${w.id}), '') || '#' || coalesce((select ${published} from ${aliasedFrom(v)} inner join ${aliasedFrom(i)} on ${i.id} = ${v.itemId} where ${i.projectId} = ${w.projectId} and exists (select 1 from ${aliasedFrom(u)} where ${u.workflowId} = ${w.id})), '') from ${aliasedFrom(w)} where ${w.id} = ${workflowId}), ''))`
}

/** A Library item's working copy, which publishing ships, as one text. */
export function itemStamp(dialect: Dialect, t: ShippedTables, itemId: SQL | string): SQL {
  const i = aliasedTable(t.libraryItems, 'sii')
  const f = aliasedTable(t.libraryItemFiles, 'sif')
  const v = aliasedTable(t.libraryVersions, 'siv')
  const files = joined(dialect, sql`${f.path} || ':' || ${f.hash}`, sql`${f.path}`)
  return sql`coalesce((select ${isoText(dialect, i.updatedAt)} || '#' || coalesce((select max(${v.seq}) from ${aliasedFrom(v)} where ${v.itemId} = ${i.id}), 0) || '#' || coalesce((select ${files} from ${aliasedFrom(f)} where ${f.itemId} = ${i.id}), '') from ${aliasedFrom(i)} where ${i.id} = ${itemId}), '')`
}

function joined(dialect: Dialect, text: SQL, orderBy: SQL): SQL {
  return dialect === 'pg'
    ? sql`string_agg(${text}, '|' order by ${orderBy})`
    : sql`group_concat(${text}, '|' order by ${orderBy})`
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
