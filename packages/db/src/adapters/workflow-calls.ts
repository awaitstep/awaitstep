import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type { WorkflowCallers } from '../item-page-types.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  jsonArrayOfValues,
  readJsonArray,
  type Dialect,
} from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

/** The tables a call reference reads and writes: who calls whom, and what a saved target may be named. */
export interface WorkflowCallTables {
  workflowCalls: unknown
  workflows: unknown
  deployments: unknown
}

/** Which callers a read counts, and which of them it may name. */
export interface CallerOptions {
  /** Only callers outside the target's workspace: what unsharing breaks. */
  otherWorkspacesOnly?: boolean
  nameable: CallerNameable
}

/** Two names are all the sentence needs: "Called by Order Flow and 2 more." */
const FIRST_CALLERS = 2

/**
 * Who may see a caller's name: a person (an access key reads as its creator)
 * names only callers in workspaces they can open, and a workspace key only
 * those in its own workspaces. The rest are counted, never named.
 */
export type CallerNameable = (callerWorkspaceId: SQL) => SQL

/**
 * The statements that make `targets` the caller's whole set of calls, for the
 * unit that saves its version: the rows follow the saved document, and a save
 * that writes nothing leaves them as they were. With `onlyIf`, each statement
 * holds only while it is true (the save's "still the version this save means").
 *
 * A target is a workflow's id, or a name one of its successful deployments
 * went out as (never its display name), matched without regard to case — a
 * deploy lowercases the Worker name. Every workflow of the caller's project
 * it names is recorded, shared or not: whether it can be reached is the
 * save's check, and Unshare needs the callers that reach it now. The insert
 * is driven from the caller's row, so it reads only its project's workflows.
 */
export function workflowCallStatements(
  tx: AnyDb,
  t: WorkflowCallTables,
  dialect: Dialect,
  callerWorkflowId: string,
  targets: readonly string[],
  onlyIf?: SQL,
): unknown[] {
  const calls = t.workflowCalls as AnyDb
  // Aliased apart: a subquery naming `workflows` again would shadow a bare
  // `"workflows"."id"` and make each comparison compare a column to itself.
  const target = aliasedTable(t.workflows as AnyDb, 'wct')
  const caller = aliasedTable(t.workflows as AnyDb, 'wcc')
  const dep = aliasedTable(t.deployments as AnyDb, 'wcd')
  const statements: unknown[] = [
    tx
      .delete(calls)
      .where(and(eq(calls.callerWorkflowId, callerWorkflowId), onlyIf))
      .returning({ caller: calls.callerWorkflowId }),
  ]
  if (targets.length === 0) return statements
  const folded = [...new Set(targets.map((name) => name.toLowerCase()))]
  const named = sql`(lower(${target.id}) in ${idList(dialect, folded)} or exists (select 1 from ${aliasedFrom(dep)} where ${dep.workflowId} = ${target.id} and ${dep.status} = 'success' and lower(${dep.serviceName}) in ${idList(dialect, folded)}))`
  statements.push(
    tx
      .insert(calls)
      .select(
        tx
          .select({ callerWorkflowId: caller.id, targetWorkflowId: target.id })
          .from(caller)
          .innerJoin(target, eq(target.projectId, caller.projectId))
          .where(
            and(eq(caller.id, callerWorkflowId), sql`${target.id} <> ${caller.id}`, named, onlyIf),
          ),
      )
      .onConflictDoNothing()
      .returning({ target: calls.targetWorkflowId }),
  )
  return statements
}

/**
 * The count of the workflows that call `target`, and up to two of their names
 * in name order, without reading the list: two correlated subqueries to use
 * as two fields of a statement already selecting the workflow row. A caller
 * in `target`'s own workspace is not broken by unsharing, so Unshare asks
 * with `otherWorkspacesOnly`; Delete takes them all.
 */
export function callersOf(
  t: WorkflowCallTables,
  dialect: Dialect,
  target: AnyDb,
  options: CallerOptions,
): { count: SQL<number>; first: SQL<unknown> } {
  const calls = aliasedTable(t.workflowCalls as AnyDb, 'wcl')
  const caller = aliasedTable(t.workflows as AnyDb, 'wcr')
  const conditions = [sql`${calls.targetWorkflowId} = ${target.id}`]
  if (options.otherWorkspacesOnly) {
    conditions.push(sql`${caller.workspaceId} <> ${target.workspaceId}`)
  }
  const from = sql`from ${aliasedFrom(calls)} inner join ${aliasedFrom(caller)} on ${caller.id} = ${calls.callerWorkflowId} where ${sql.join(conditions, sql` and `)}`
  const picked = sql.identifier('first_caller')
  const pickedName = sql`${picked}.${sql.identifier('name')}`
  const count = sql<number>`(select count(*) ${from})`.mapWith(Number)
  const nameable = options.nameable(sql`${caller.workspaceId}`)
  const first = sql`(select ${jsonArrayOfValues(dialect, pickedName, pickedName)} from (select ${caller.name} as name ${from} and ${nameable} order by ${caller.name} limit ${FIRST_CALLERS}) ${picked})`
  return { count, first }
}

/** `callersOf` as the row it answers: the count and the names, from one statement's fields. */
export async function readCallers(
  db: AnyDb,
  t: WorkflowCallTables,
  dialect: Dialect,
  workflowId: string,
  options: CallerOptions,
): Promise<WorkflowCallers> {
  const target = aliasedTable(t.workflows as AnyDb, 'wct')
  const { count, first } = callersOf(t, dialect, target, options)
  const rows = await db
    .select({ count: fieldOf(count), first: fieldOf(first) })
    .from(target)
    .where(eq(target.id, workflowId))
    .limit(1)
  return { count: Number(rows[0]?.count ?? 0), first: readJsonArray<string>(rows[0]?.first) }
}
