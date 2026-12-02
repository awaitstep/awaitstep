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

function encoded(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function decoded(text: string): Uint8Array<ArrayBuffer> | null {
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

export async function signReportToken(secret: string, claims: ReportClaims): Promise<string> {
  const payload = encoded(encoder.encode(JSON.stringify(claims)))
  const signature = await crypto.subtle.sign('HMAC', await keyOf(secret), encoder.encode(payload))
  return `${payload}.${encoded(new Uint8Array(signature))}`
}

/** The token's claims, or null when this API didn't sign it. Whether its key still holds is the database's to say. */
export async function readReportToken(secret: string, token: string): Promise<ReportClaims | null> {
  const [payload, signature, ...rest] = token.split('.')
  const given = decoded(signature ?? '')
  const claims = decoded(payload ?? '')
  if (!claims || !given || rest.length > 0) return null
  const key = await keyOf(secret)
  const valid = await crypto.subtle.verify('HMAC', key, given, encoder.encode(payload))
  return valid ? (JSON.parse(new TextDecoder().decode(claims)) as ReportClaims) : null
}
