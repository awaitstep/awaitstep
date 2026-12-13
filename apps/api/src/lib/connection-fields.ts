import type { ConnectionTokenStatus, DeployConnections } from '@awaitstep/ir'
import type { ConnectionFacts, DeployTargetRow } from '@awaitstep/db'
import { resolveProvider } from './provider-resolver.js'
import { acceptsConnections, hasProvider, isInstanceOperated } from './provider-registry.js'
import { parseCredentials } from './connection-token.js'

/** A provider's own credential-shape refusal, if it has one. */
export function credentialError(
  provider: string,
  credentials: Record<string, string>,
): { field: string; error: string } | null {
  // An extension provider the instance operates itself takes no user accounts.
  if (!acceptsConnections(provider)) {
    return { field: 'provider', error: `Unsupported provider: ${provider}` }
  }
  // A validator that throws is a provider bug, not permission to store the
  // credentials: let it surface as a 500/failure instead of failing open.
  return resolveProvider(provider).validateCredentials?.(credentials) ?? null
}

/**
 * What only an OAuth flow writes into stored credentials. Refresh, revoke,
 * reconnect and `canDeploy` all read them off the row, so a pasted token that
 * carried them could pass itself off as a grant.
 */
const GRANT_ONLY_CREDENTIALS = ['authKind', 'refreshToken', 'scopes'] as const

/** Refuses pasted credentials that name a field only an OAuth grant has. */
export function pastedCredentialError(
  credentials: Record<string, string>,
): { field: string; error: string } | null {
  const taken = GRANT_ONLY_CREDENTIALS.find((key) => Object.hasOwn(credentials, key))
  return taken ? { field: taken, error: `A pasted token can’t set “${taken}”` } : null
}

/**
 * Whether new credentials name another account than the stored ones. A takedown deletes the Worker on the
 * account the connection names: pointed elsewhere while something is deployed, it finds nothing there,
 * says so, and the Worker runs on where it was. Stored credentials that can't be read name no account to
 * change from (nothing could be taken down with them either).
 */
export function namesAnotherAccount(stored: string, next: Record<string, string>): boolean {
  const before = parseCredentials(stored).accountId
  return Boolean(before && next.accountId && next.accountId !== before)
}

/**
 * Whether stored credentials may name the account `mine` names. Ones that can't be read, or name none,
 * may: this is asked before deleting a Worker there, and an account that can't be told apart is not one
 * to delete from.
 */
export function mayBeSameAccount(stored: string, mine: Record<string, string>): boolean {
  const there = parseCredentials(stored).accountId
  return !there || !mine.accountId || there === mine.accountId
}

/** Why a connection the instance operates can't be changed; the answer to every write on one. */
export const MANAGED_CONNECTION = 'This connection is managed for you and can’t be changed'

/** `managed: true` for a connection the instance operates; nothing otherwise. */
export function managedMark(provider: string): { managed?: true } {
  return isInstanceOperated(provider) ? { managed: true } : {}
}

export function parseTokenStatus(value: string): ConnectionTokenStatus {
  return value === 'active' || value === 'invalid' ? value : 'unchecked'
}

/** An OAuth grant renews itself; an API token is pasted and expires on its own. */
export function authKindOf(credentials: string): 'api-token' | 'oauth' {
  return parseCredentials(credentials).authKind === 'oauth' ? 'oauth' : 'api-token'
}

/**
 * What is not secret about credentials: the account named by its last four
 * characters, how they were granted, and whether their provider reads them as
 * able to deploy at all (an OAuth grant may lack the permission a deploy
 * needs; yes when the provider has no such rule). Stored beside the
 * credentials by every write of them, so no list decrypts them to show it.
 */
export function connectionFacts(
  provider: string,
  credentials: Record<string, string>,
): ConnectionFacts {
  const accountId: unknown = credentials.accountId
  return {
    accountSuffix:
      typeof accountId === 'string' && accountId.length > 0 ? accountId.slice(-4) : null,
    authKind: credentials.authKind === 'oauth' ? 'oauth' : 'api-token',
    canDeploy:
      !hasProvider(provider) || (resolveProvider(provider).canDeployWith?.(credentials) ?? true),
  }
}

/** Credentials as a write stores them: the JSON that is encrypted, and their facts beside it. */
export function storable(
  provider: string,
  credentials: Record<string, string>,
): { credentials: string; facts: ConnectionFacts } {
  return { credentials: JSON.stringify(credentials), facts: connectionFacts(provider, credentials) }
}

/**
 * Whether a listed account can deploy: what its credentials' write stored,
 * and always yes for a provider this instance no longer knows, whose row is
 * still listed.
 */
export function canDeployNow(row: { provider: string; canDeploy: boolean }): boolean {
  return !hasProvider(row.provider) || row.canDeploy
}

/** The accounts Deploy offers, the workspace's (else the project's) default chosen. */
export function deployConnections(
  rows: DeployTargetRow[],
  deployedWith: DeployConnections['deployedWith'],
): DeployConnections {
  return {
    defaultId: rows.find((row) => row.chosen)?.id ?? null,
    deployedWith,
    connections: rows.map((row) => {
      const { authKind } = row
      return {
        id: row.id,
        provider: row.provider,
        ...managedMark(row.provider),
        name: row.name,
        accountSuffix: row.accountSuffix,
        scope: row.scope,
        tokenStatus: parseTokenStatus(row.tokenStatus),
        tokenExpiresAt: row.tokenExpiresAt,
        // An OAuth grant renews itself: Deploy's token line must not read its expiry as a warning.
        authKind,
        canDeploy: canDeployNow(row),
      }
    }),
  }
}
