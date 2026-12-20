// Signed requests between a deployed Worker's tracker and the app, in both directions: the tracker's
// deliveries to the app, and the app's flush calls to the Worker. The secret never travels.

export const SIGNATURE_HEADER = 'x-awaitstep-signature'
export const TIMESTAMP_HEADER = 'x-awaitstep-timestamp'
export const KEY_HEADER = 'x-awaitstep-key'
/** A signed request older or newer than this is refused, so a captured one can't be sent again later. */
export const SIGNATURE_WINDOW_MS = 5 * 60_000

/** What a key id may be: it has no `:`, so it can't run into the body in the signed text. */
const KEY_ID = /^[A-Za-z0-9_-]{1,2048}$/

/** Part of the signature, so a delivery can't pass as a flush call or a function's call report, or the other way round. */
export type SignedKind = 'run-report' | 'flush' | 'call-report'

/**
 * A deploy's report token as what a request is signed with. The token is two parts: the first says whose
 * runs it reports and travels with every request as the key id; the second is the app's own signature of
 * the first, which only the app and the deploy hold, and is the secret. Null for what is no such token.
 */
export function reportCredentials(
  token: string | undefined,
): { key: string; secret: string } | null {
  const [key, secret, ...rest] = (token ?? '').split('.')
  if (!key || !secret || rest.length > 0 || !KEY_ID.test(key)) return null
  return { key, secret }
}

/** The request's body as text, or null if it is longer than `limit` bytes. Stops reading at the limit. */
export async function boundedText(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string | null> {
  if (!body) return ''
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(all)
}

function hmacKey(secret: string, use: 'sign' | 'verify') {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [use],
  )
}

function signedText(at: string, key: string, kind: SignedKind, body: string) {
  return new TextEncoder().encode(`v1:${at}:${key}:${kind}:${body}`)
}

const toHex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** Headers for a signed request: the key id and the time travel signed. */
export async function signedHeaders(
  credentials: { key: string; secret: string },
  kind: SignedKind,
  body: string,
  now = Date.now(),
): Promise<Record<string, string>> {
  const at = String(now)
  const mac = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(credentials.secret, 'sign'),
    signedText(at, credentials.key, kind, body),
  )
  return { [SIGNATURE_HEADER]: toHex(mac), [TIMESTAMP_HEADER]: at, [KEY_HEADER]: credentials.key }
}

/**
 * The key a request was signed with, or null if its signature, time or kind is wrong. `secretFor` gives the
 * secret a key id is signed with, or nothing for a key it does not know. Compared in constant time.
 */
export async function verifiedKey(
  secretFor: (key: string) => string | undefined | Promise<string | undefined>,
  header: (name: string) => string | null | undefined,
  kind: SignedKind,
  body: string,
  now = Date.now(),
): Promise<string | null> {
  const sig = header(SIGNATURE_HEADER) ?? ''
  const at = header(TIMESTAMP_HEADER) ?? ''
  const key = header(KEY_HEADER) ?? ''
  // The cheap checks first: a request that is plainly not ours costs no lookup of a secret and no HMAC.
  if (!KEY_ID.test(key) || !/^[0-9a-f]{64}$/.test(sig) || !/^\d{1,15}$/.test(at)) return null
  if (Math.abs(now - Number(at)) > SIGNATURE_WINDOW_MS) return null
  const secret = await secretFor(key)
  if (!secret) return null
  const mac = new Uint8Array(sig.match(/../g)!.map((h) => parseInt(h, 16)))
  const ok = await crypto.subtle.verify(
    'HMAC',
    await hmacKey(secret, 'verify'),
    mac,
    signedText(at, key, kind, body),
  )
  return ok ? key : null
}
