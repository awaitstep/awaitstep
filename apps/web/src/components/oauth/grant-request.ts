import type { KeyLevel, KeyPermissions, KeyPreset } from '../../types/dashboard/api-keys'
import { ApiError, request } from '../../lib/api-client'

/** What the person picked on the consent page: where the app works and what it may do. */
export interface GrantChoice {
  org: string
  level: KeyLevel
  projectId: string | null
  workspaceId: string | null
  permissions: KeyPermissions
}

/** The address a grant is made at: the level it belongs to, as the keys API reads it. */
export function grantAddress(choice: GrantChoice): string {
  const params = new URLSearchParams({ org: choice.org })
  if (choice.level !== 'organization' && choice.projectId) {
    params.set('projectId', choice.projectId)
  }
  if (choice.level === 'workspace' && choice.workspaceId) {
    params.set('workspaceId', choice.workspaceId)
  }
  return params.toString()
}

/** The authorization request the consent page was opened with, as the provider signed it. */
export function signedOAuthQuery(): string {
  return window.location.search.replace(/^\?/, '')
}

/** A place the person may pick on the consent page, as the API sends it. */
export interface ConsentPlace {
  key: string
  level: KeyLevel
  name: string
  projectId: string | null
  projectName: string | null
  workspaceId: string | null
  /** Below the organization in dashboard paths, e.g. `sales/eu`; empty for the organization. */
  path: string
  /** Why they can't give access here; null when they can. */
  refusal: string | null
  /** The most their role lets them give here. */
  ceiling: KeyPermissions
}

/** The access the app already has from this person in the organization. */
/** What the app already has from this person: its preset once capped at their role, where, until when. */
export interface ExistingGrant {
  access: KeyPreset | 'custom'
  placeName: string | null
  expiresAt: string | null
}

export interface ConsentPage {
  places: ConsentPlace[]
  existing: ExistingGrant | null
}

/** The consent page's own read: its places, with ceilings, and what the app already has. */
export function fetchConsentPage(org: string, clientId: string): Promise<ConsentPage> {
  const params = new URLSearchParams({ org, client_id: clientId })
  return request(`/api-keys/oauth-grant/page?${params}`)
}

export function createGrant(
  choice: GrantChoice,
  client: { id: string; name: string | null },
): Promise<{ id: string }> {
  return request(`/api-keys/oauth-grant?${grantAddress(choice)}`, {
    method: 'POST',
    body: JSON.stringify({
      level: choice.level,
      permissions: choice.permissions,
      clientId: client.id,
      ...(client.name && { clientName: client.name }),
    }),
  })
}

/** Answers the authorization: the provider returns where to send the browser next. */
export async function answerConsent(accept: boolean): Promise<string> {
  const res = await fetch('/api/auth/oauth2/consent', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ accept, oauth_query: signedOAuthQuery() }),
  })
  const body = (await res.json().catch(() => null)) as {
    url?: string
    error_description?: string
    message?: string
  } | null
  if (!res.ok || !body?.url) {
    const reason = body?.error_description ?? body?.message
    // An answer without an address to go to is a failure whatever its status.
    throw new ApiError(reason ?? 'The consent was not recorded', res.ok ? 500 : res.status, {
      hasReason: Boolean(reason),
    })
  }
  return body.url
}

/** The app asking, by the name it registered with. */
export async function fetchClientName(clientId: string): Promise<string | null> {
  const res = await fetch(
    `/api/auth/oauth2/public-client?${new URLSearchParams({ client_id: clientId })}`,
    { credentials: 'include' },
  )
  if (!res.ok) return null
  const body = (await res.json().catch(() => null)) as { client_name?: string } | null
  return body?.client_name ?? null
}
