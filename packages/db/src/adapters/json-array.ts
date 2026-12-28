import { getTableName, sql, type DriverValueDecoder, type SQL } from 'drizzle-orm'

export type Dialect = 'sqlite' | 'pg'

/**
 * A JSON array of objects aggregated over the rows of a subquery — the way to
 * carry a list (a project's workspaces, an org's members) on the row that
 * owns it, so a listing stays one statement. The two dialects spell the
 * functions differently and disagree on the empty case (pg aggregates to
 * NULL), which `readJsonArray` evens out on the way back.
 *
 * `fields` maps each key of the objects to the column or expression for it.
 */
export function jsonArrayOf(
  dialect: Dialect,
  fields: Record<string, SQL | unknown>,
  orderBy?: SQL,
): SQL {
  return jsonArrayOfValues(dialect, jsonObjectOf(dialect, fields), orderBy)
}

/**
 * One JSON object built in SQL, `fields` mapping each key to its column or
 * expression. Inside a subquery that finds no row it is NULL, which
 * `readJsonObject` reads as null.
 */
export function jsonObjectOf(dialect: Dialect, fields: Record<string, SQL | unknown>): SQL {
  const pairs = Object.entries(fields).flatMap(([key, value]) => [
    sql.raw(`'${key}'`),
    value as SQL,
  ])
  const object = sql.join(pairs, sql`, `)
  return dialect === 'pg' ? sql`json_build_object(${object})` : sql`json_object(${object})`
}

/**
 * Stored JSON text as Postgres can unpack it: a NUL or half an emoji, which
 * people's code may hold, fails the statement as soon as anything beside it
 * is read. Both are only ever written as escapes, and read as `\ufffd` here.
 */
export function jsonWhole(text: SQL): SQL {
  return sql`regexp_replace(${text}, ${String.raw`\\u(0000|[dD][89a-fA-F][0-9a-fA-F]{2})`}, ${String.raw`\\ufffd`}, 'g')::json`
}

/**
 * A list of ids as one bound JSON parameter unpacked in SQL — `x in
 * ${idList(dialect, ids)}` — so a long list never meets D1's cap of 100
 * parameters per statement. An empty list matches nothing.
 */
export function idList(dialect: Dialect, ids: string[]): SQL {
  const json = JSON.stringify(ids)
  return dialect === 'pg'
    ? sql`(select json_array_elements_text(${json}::json))`
    : sql`(select value from json_each(${json}))`
}

/**
 * A list of objects as one bound JSON parameter, read as rows: `listed` goes
 * in FROM, and `at(key)` is a row's field as text. However many there are,
 * one parameter. The keys must be the caller's own names, never input.
 */
export function listedRows(
  dialect: Dialect,
  rows: readonly object[],
): { listed: SQL; at: (key: string) => SQL } {
  const pg = dialect === 'pg'
  const json = JSON.stringify(rows)
  return {
    listed: pg
      ? sql`json_array_elements(${json}::json) as listed(value)`
      : sql`json_each(${json}) as listed`,
    at: (key) => sql.raw(pg ? `listed.value->>'${key}'` : `json_extract(listed.value, '$.${key}')`),
  }
}

/** As `jsonArrayOf`, for a list of scalars: the last run statuses of a workflow. */
export function jsonArrayOfValues(dialect: Dialect, value: SQL, orderBy?: SQL): SQL {
  const ordered = orderBy ? sql`${value} order by ${orderBy}` : value
  return dialect === 'pg'
    ? sql`coalesce(json_agg(${ordered}), '[]'::json)`
    : sql`json_group_array(${ordered})`
}

/**
 * A JSON aggregate nested inside another: sqlite's `json_object` would embed
 * the inner text as a string unless it is marked as JSON; pg's `json_agg`
 * already yields json.
 */
export function nestedJson(dialect: Dialect, value: SQL): SQL {
  return dialect === 'pg' ? value : sql`json(${value})`
}

/**
 * A select field that names columns of other aliases (a correlated
 * subquery): in a statement with no joins drizzle rewrites every column
 * chunk at the top level of a field to its bare name, as if it were the one
 * table's, so `"ov"."name" = "v"."name"` would reach the driver as
 * `"name" = "name"`. Nesting the expression once keeps its qualifiers.
 * The wrapper keeps the expression's `mapWith` decoder: Postgres returns a
 * `count(*)` as text, so a count read through a bare wrapper compares as "1".
 */
export function fieldOf<T>(expr: SQL<T>): SQL<T> {
  // drizzle keeps the decoder on the instance but leaves it out of the typings.
  const { decoder } = expr as unknown as { decoder: DriverValueDecoder<T, unknown> }
  return sql<T>`${expr}`.mapWith(decoder)
}

/** A `jsonObjectOf` subquery as the driver returns it: text on sqlite, parsed JSON on pg. */
export function readJsonObject<T>(value: unknown): T | null {
  if (value == null) return null
  if (typeof value === 'string') return JSON.parse(value) as T
  return value as T
}

/** The aggregate as the driver returns it: text on sqlite, parsed JSON on pg. */
export function readJsonArray<T>(value: unknown): T[] {
  if (value == null) return []
  if (typeof value === 'string') return JSON.parse(value) as T[]
  return value as T[]
}

/**
 * An aliased table as a FROM or JOIN operand inside a `sql` template:
 * `"projects" "cp"`. Embedding the alias itself renders only `"cp"`, which
 * names no table.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function aliasedFrom(table: any): SQL {
  // The original name is on the table under drizzle's own symbol; the alias is
  // what getTableName reports for an aliased table.
  const original = (table as Record<symbol, string>)[ORIGINAL_NAME]!
  return sql`${sql.identifier(original)} ${sql.identifier(getTableName(table))}`
}

const ORIGINAL_NAME = Symbol.for('drizzle:OriginalName')

/**
 * A timestamp column as ISO 8601 UTC text inside a JSON object: pg's
 * `timestamp` would embed as `2026-10-28T12:00:00` with no zone; sqlite
 * already stores the ISO string.
 */
export function isoText(dialect: Dialect, column: unknown): SQL<string> {
  return dialect === 'pg'
    ? sql<string>`to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
    : sql<string>`${column}`
}

/** A condition as a JSON boolean inside a JSON object: sqlite would embed 0 or 1. */
export function jsonBool(dialect: Dialect, condition: SQL): SQL<boolean> {
  return dialect === 'pg'
    ? sql<boolean>`(${condition})`
    : sql<boolean>`json(case when ${condition} then 'true' else 'false' end)`
}
