import type { AddableAccount, OrgAccountCard, ProjectAccount } from '@awaitstep/ir'
import type { AvailableConnectionRow, ConnectionListRow, ProjectAccountRow } from '@awaitstep/db'
import { canDeployWithScopes } from '@awaitstep/provider-cloudflare'
import { accountSuffixOf, authKindOf, parseTokenStatus, scopesOf } from './connection-fields.js'

// Account rows → the pages' shapes. Derived from the decrypted credentials, which stay here.

/** What a token line reads off an account. */
function tokenFields(row: {
  credentials: string
  tokenStatus: string
  tokenExpiresAt: string | null
}) {
  const authKind = authKindOf(row.credentials)
  return {
    accountSuffix: accountSuffixOf(row.credentials),
    authKind,
    canDeploy: authKind !== 'oauth' || canDeployWithScopes(scopesOf(row.credentials)),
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
    accountSuffix: accountSuffixOf(row.credentials),
    tokenStatus: parseTokenStatus(row.tokenStatus),
    tokenExpiresAt: row.tokenExpiresAt,
    state: row.state,
    restrictedTo: row.restrictedTo,
  }
}
