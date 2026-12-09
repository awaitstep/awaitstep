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
 * A locked version is live: a `success` row carrying a locked version that no
 * newer `success` row for the same account replaced. `connectionId` limits it
 * to one account; without it, any account of the workflow. A taken-down row is
 * history and a deleted version has no lock, so neither matches. Only an
 * account in the workflow's own organization counts, as on the item's page
 * (`item_live`): one left behind when its project moved is live nowhere the
 * dashboard can show, so it could never be unlocked there.
 */
export function lockedLiveVersion(
  t: LiveLockTables,
  workflowId: string,
  connectionId?: string,
): SQL {
  const live = aliasedTable(t.deployments, 'llv')
  const version = aliasedTable(t.workflowVersions, 'llvv')
  const account = aliasedTable(t.connections, 'llvc')
  const workflow = aliasedTable(t.workflows, 'llvw')
  const project = aliasedTable(t.projects, 'llvp')
  const newer = aliasedTable(t.deployments, 'llvn')
  const onAccount =
    connectionId === undefined ? sql`` : sql` and ${at('llv', 'connection_id')} = ${connectionId}`
  return sql`exists (
    select 1
    from ${aliasedFrom(live)}
    inner join ${aliasedFrom(version)} on ${at('llvv', 'id')} = ${at('llv', 'version_id')}
    inner join ${aliasedFrom(account)} on ${at('llvc', 'id')} = ${at('llv', 'connection_id')}
    inner join ${aliasedFrom(workflow)} on ${at('llvw', 'id')} = ${at('llv', 'workflow_id')}
    inner join ${aliasedFrom(project)} on ${at('llvp', 'id')} = ${at('llvw', 'project_id')}
      and ${at('llvp', 'organization_id')} = ${at('llvc', 'organization_id')}
    where ${at('llv', 'workflow_id')} = ${workflowId}
      and ${at('llv', 'status')} = 'success'
      and ${at('llvv', 'locked')} = 1${onAccount}
      and not exists (
        select 1
        from ${aliasedFrom(newer)}
        where ${at('llvn', 'workflow_id')} = ${at('llv', 'workflow_id')}
          and ${at('llvn', 'connection_id')} = ${at('llv', 'connection_id')}
          and ${at('llvn', 'status')} = 'success'
          and (${at('llvn', 'created_at')} > ${at('llv', 'created_at')}
            or (${at('llvn', 'created_at')} = ${at('llv', 'created_at')}
              and ${at('llvn', 'id')} > ${at('llv', 'id')}))
      )
  )`
}
