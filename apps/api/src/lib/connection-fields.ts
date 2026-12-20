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
 * Whether new credentials name another account than the stored ones: `unknown` when that can't be told
 * (credentials saved under another encryption key, and no account id kept beside them). Either of the two
 * is refused while anything is deployed with the connection: a take down would look for its Workers in
 * the wrong account. The kept account id, or failing that its last characters, stands in for unreadable
 * credentials: a match on those is taken as the same account, since the token was just checked to reach
 * the account named and only an admin of both could mix up two that end alike.
 */
export function accountMove(
  stored: { credentials: string; accountId?: string | null; accountSuffix?: string | null },
  next: Record<string, string>,
): 'same' | 'other' | 'unknown' {
  // Account ids are compared as Cloudflare treats them: letter case aside.
  const asked = next.accountId?.toLowerCase()
  if (!asked) return 'same'
  const before = (parseCredentials(stored.credentials).accountId || stored.accountId)?.toLowerCase()
  if (before) return asked === before ? 'same' : 'other'
  const suffix = stored.accountSuffix?.toLowerCase()
  if (suffix) return asked.endsWith(suffix) ? 'same' : 'other'
  return 'unknown'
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
 * What is not secret about credentials: the account they deploy into, as their provider names it (the
 * account a version lock holds on; null where the provider names none), the account by its last four
 * characters for display, how they were granted, and whether their provider reads them as
 * able to deploy at all (an OAuth grant may lack the permission a deploy
 * needs; yes when the provider has no such rule). Stored beside the
 * credentials by every write of them, so no list decrypts them to show it.
 */
export function connectionFacts(
  provider: string,
  credentials: Record<string, string>,
): ConnectionFacts {
  const accountId: unknown = credentials.accountId
  const known = hasProvider(provider) ? resolveProvider(provider) : null
  return {
    accountSuffix:
      typeof accountId === 'string' && accountId.length > 0 ? accountId.slice(-4) : null,
    accountId: known?.deployAccountOf?.(credentials) ?? null,
    authKind: credentials.authKind === 'oauth' ? 'oauth' : 'api-token',
    canDeploy: known === null || (known.canDeployWith?.(credentials) ?? true),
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
