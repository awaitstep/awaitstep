/** What one deploy's token stands for: it can report that deploy's runs, and nothing else. */
export interface ReportClaims {
  organizationId: string
  workflowId: string
  connectionId: string
  versionId: string
  versionNumber: number
  /** The workflow's report key on that account: gone, or changed, the token is worth nothing. */
  key: string
}

const encoder = new TextEncoder()

export function encoded(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function decoded(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[\w-]+$/.test(text) || text.length % 4 === 1) return null
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function keyOf(secret: string): Promise<CryptoKey> {
  // Its own key: a report token is never a valid signature of anything else the secret signs.
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(`run-reports:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

/**
 * A deploy's token. The same claims always give the same token, whatever order they were written in: the
 * app makes it again from them when it signs a call to that deploy (a flush), and the two must match.
 */
export async function signReportToken(secret: string, claims: ReportClaims): Promise<string> {
  const { organizationId, workflowId, connectionId, versionId, versionNumber, key } = claims
  const ordered = { organizationId, workflowId, connectionId, versionId, versionNumber, key }
  const payload = encoded(encoder.encode(JSON.stringify(ordered)))
  return `${payload}.${await reportSigningSecret(secret, payload)}`
}

/**
 * What a deploy signs its requests with: the second part of its token, this API's own signature of the
 * first. It never travels after the deploy; a request signed with it proves its sender holds the token.
 */
export async function reportSigningSecret(secret: string, payload: string): Promise<string> {
  const signature = await crypto.subtle.sign('HMAC', await keyOf(secret), encoder.encode(payload))
  return encoded(new Uint8Array(signature))
}

/**
 * The claims in a token's first part. Only for one a request was signed under: the signature is what says
 * this API wrote them. Null for what is not claims at all.
 */
export function reportClaimsOf(payload: string): ReportClaims | null {
  const bytes = decoded(payload)
  if (!bytes) return null
  try {
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ReportClaims> | null
    const text = (value: unknown) => typeof value === 'string' && value !== ''
    return claims &&
      text(claims.organizationId) &&
      text(claims.workflowId) &&
      text(claims.connectionId) &&
      text(claims.versionId) &&
      text(claims.key) &&
      Number.isSafeInteger(claims.versionNumber)
      ? (claims as ReportClaims)
      : null
  } catch {
    return null
  }
}
