import type { AddableAccount, OrgAccountCard, ProjectAccount } from '@awaitstep/ir'
import type {
  AvailableConnectionRow,
  ConnectionFacts,
  ConnectionListRow,
  ProjectAccountRow,
} from '@awaitstep/db'
import { canDeployNow, parseTokenStatus } from './connection-fields.js'

// Account rows → the pages' shapes. What they show of an account's credentials was stored beside them.

/** What a token line reads off an account. */
function tokenFields(
  row: ConnectionFacts & { provider: string; tokenStatus: string; tokenExpiresAt: string | null },
) {
  return {
    accountSuffix: row.accountSuffix,
    authKind: row.authKind,
    canDeploy: canDeployNow(row),
    tokenStatus: parseTokenStatus(row.tokenStatus),
    tokenExpiresAt: row.tokenExpiresAt,
  }
}

export function orgAccountCard(row: ConnectionListRow): OrgAccountCard {
  return {
    id: row.id,
    name: row.name,
    createdByName: row.createdByName,
    ...tokenFields(row),
    allProjects: row.allProjects,
    projects: row.projects.map(({ id, name }) => ({ id, name })),
    hiddenProjects: row.hiddenProjects,
    deployments: row.deployments,
  }
}

export function projectAccount(row: ProjectAccountRow): ProjectAccount {
  return {
    id: row.id,
    name: row.name,
    createdByName: row.createdByName,
    scope: row.scope,
    ...tokenFields(row),
    isDefault: row.isDefault,
    available: row.available,
    deployments: row.deployments,
    deployedFrom: row.deployedFrom,
  }
}

export function addableAccount(row: AvailableConnectionRow): AddableAccount {
  return {
    id: row.id,
    name: row.name,
    accountSuffix: row.accountSuffix,
    tokenStatus: parseTokenStatus(row.tokenStatus),
    tokenExpiresAt: row.tokenExpiresAt,
    state: row.state,
    restrictedTo: row.restrictedTo,
  }
}
