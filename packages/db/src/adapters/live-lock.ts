import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { aliasedFrom } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** The tables the rule reads. */
export interface LiveLockTables {
  deployments: AnyTable
  workflowVersions: AnyTable
  connections: AnyTable
  workflows: AnyTable
  projects: AnyTable
}

/** A column of one of the aliases below, qualified: a raw `sql` template does not name its table. */
function at(alias: string, column: string): SQL {
  return sql.raw(`${alias}.${column}`)
}

/**
 * Where the rule looks. `workflowId`: one workflow's deploys, or (null) any workflow's. `connectionId`:
 * the account that connection reaches (a value, or a column of the statement around it), else any.
 * `through: 'connection'`: only deploys that went out through that connection itself, as for deleting it,
 * which records only its own deploys as down.
 */
export interface LiveLockScope {
  workflowId: string | null
  connectionId?: string | SQL
  through?: 'account' | 'connection'
}

/**
 * Two connections (aliases `a`, `b`) deploy into one place: the same provider account in one organization.
 * By the account id the provider names (lower case; '' names none), or, while one of them has yet to be
 * read for it (null), by its last characters: a lock then holds a little wide rather than not at all.
 */
function sameAccount(a: string, b: string): SQL {
  return sql`(${at(a, 'provider')} = ${at(b, 'provider')}
    and ${at(a, 'organization_id')} = ${at(b, 'organization_id')}
    and ((${at(a, 'account_id')} <> '' and ${at(a, 'account_id')} = ${at(b, 'account_id')})
      or ((${at(a, 'account_id')} is null or ${at(b, 'account_id')} is null)
        and ${at(a, 'account_suffix')} is not null
        and lower(${at(a, 'account_suffix')}) = lower(${at(b, 'account_suffix')}))))`
}

/**
 * Two connections (aliases `a`, `b`) name the same provider account in one organization. Stricter than
 * {@link sameAccount}: for what is shown or recorded as running there, a likely match is not enough.
 */
export function sameNamedAccount(a: string, b: string): SQL {
  return sql`(${at(a, 'provider')} = ${at(b, 'provider')}
    and ${at(a, 'organization_id')} = ${at(b, 'organization_id')}
    and ${at(a, 'account_id')} <> '' and ${at(a, 'account_id')} = ${at(b, 'account_id')})`
}

/**
 * A deploy (its `connectionId` column) went out to the account the connection `id` reaches, through it or
 * another connection to that account. `id` is a value, or a column of the statement around it.
 */
export function deployedToAccountOf(connections: AnyTable, deployed: AnyTable, id: SQL): SQL {
  const named = aliasedTable(connections, 'dan')
  const sibling = aliasedTable(connections, 'das')
  return sql`(${deployed} = ${id} or ${deployed} in (select ${at('das', 'id')} from ${aliasedFrom(sibling)} inner join ${aliasedFrom(named)} on ${at('dan', 'id')} = ${id} where ${sameNamedAccount('das', 'dan')}))`
}

/**
 * `from … where …` of the deploys whose locked version is live: a `success` row carrying a locked version
 * that no newer `success` row on the same account replaced. An account is a connection together with every
 * other connection to the same provider account ({@link sameAccount}): a deploy or take down through either
 * acts on the one Worker named after the workflow there. A taken-down row is history and a deleted version
 * has no lock, so neither matches. Only an account in the workflow's own organization counts, as on the
 * item's page (`item_live`): one left behind when its project moved is live nowhere the dashboard can show,
 * so it could never be unlocked there.
 */
function lockedLiveRows(t: LiveLockTables, scope: LiveLockScope): SQL {
  const live = aliasedTable(t.deployments, 'llv')
  const version = aliasedTable(t.workflowVersions, 'llvv')
  const account = aliasedTable(t.connections, 'llvc')
  const workflow = aliasedTable(t.workflows, 'llvw')
  const project = aliasedTable(t.projects, 'llvp')
  const newer = aliasedTable(t.deployments, 'llvn')
  const named = aliasedTable(t.connections, 'llvt')
  const sibling = aliasedTable(t.connections, 'llvo')
  const { workflowId, connectionId, through = 'account' } = scope
  const ofWorkflow =
    workflowId === null ? sql`1 = 1` : sql`${at('llv', 'workflow_id')} = ${workflowId}`
  let onAccount = sql``
  if (connectionId !== undefined && through === 'connection') {
    onAccount = sql` and ${at('llv', 'connection_id')} = ${connectionId}`
  } else if (connectionId !== undefined) {
    onAccount = sql` and exists (select 1 from ${aliasedFrom(named)} where ${at('llvt', 'id')} = ${connectionId}
      and (${at('llvt', 'id')} = ${at('llvc', 'id')} or ${sameAccount('llvc', 'llvt')}))`
  }
  return sql`from ${aliasedFrom(live)}
    inner join ${aliasedFrom(version)} on ${at('llvv', 'id')} = ${at('llv', 'version_id')}
    inner join ${aliasedFrom(account)} on ${at('llvc', 'id')} = ${at('llv', 'connection_id')}
    inner join ${aliasedFrom(workflow)} on ${at('llvw', 'id')} = ${at('llv', 'workflow_id')}
    inner join ${aliasedFrom(project)} on ${at('llvp', 'id')} = ${at('llvw', 'project_id')}
      and ${at('llvp', 'organization_id')} = ${at('llvc', 'organization_id')}
    where ${ofWorkflow}
      and ${at('llv', 'status')} = 'success'
      and ${at('llvv', 'locked')} = 1${onAccount}
      and not exists (
        select 1
        from ${aliasedFrom(newer)}
        where ${at('llvn', 'workflow_id')} = ${at('llv', 'workflow_id')}
          and (${at('llvn', 'connection_id')} = ${at('llv', 'connection_id')}
            or ${at('llvn', 'connection_id')} in (
              select ${at('llvo', 'id')} from ${aliasedFrom(sibling)} where ${sameAccount('llvo', 'llvc')}))
          and ${at('llvn', 'status')} = 'success'
          and (${at('llvn', 'created_at')} > ${at('llv', 'created_at')}
            or (${at('llvn', 'created_at')} = ${at('llv', 'created_at')}
              and ${at('llvn', 'id')} > ${at('llv', 'id')}))
      )`
}
/**
 * A locked version is live (see {@link lockedLiveRows}). `connectionId` limits it to the account that
 * connection reaches; without it, any account of the workflow.
 */
export function lockedLiveVersion(
  t: LiveLockTables,
  workflowId: string,
  connectionId?: string,
): SQL {
  return lockedLiveIn(t, { workflowId, connectionId })
}

/** {@link lockedLiveVersion} over any scope: every workflow, or a connection named by a column. */
export function lockedLiveIn(t: LiveLockTables, scope: LiveLockScope): SQL {
  return sql`exists (select 1 ${lockedLiveRows(t, scope)})`
}

/** The number of the newest locked version live in the scope, or null: what a refusal names. */
export function lockedLiveVersionNumber(
  t: LiveLockTables,
  scope: LiveLockScope,
): SQL<number | null> {
  return sql<
    number | null
  >`(select coalesce(${at('llvv', 'version')}, ${at('llv', 'version_number')}) ${lockedLiveRows(t, scope)} order by ${at('llv', 'created_at')} desc, ${at('llv', 'id')} desc limit 1)`
}
