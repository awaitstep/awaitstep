import { decoded, encoded } from './run-report-token.js'

/**
 * Says a call is one the app made, and so records itself: handed to the function with the call, and back
 * to the app with the function's report of it. The function cannot read or make one; the app's signature
 * is what says the app wrote it.
 */
export interface CallTicket {
  /** The function the call was made to: a ticket is good for no other. */
  workflowId: string
  /** When the call was made (ms). */
  at: number
}

/**
 * How far from a ticket's own time the call it came back with may have begun: the app makes the call as
 * soon as it has signed the ticket, so this is two clocks' difference and no more. A ticket that got out
 * is good for no call made later.
 */
export const CALL_TICKET_FRESH_MS = 5 * 60_000

const encoder = new TextEncoder()

function keyOf(secret: string, use: 'sign' | 'verify'): Promise<CryptoKey> {
  // Its own key: a ticket is never a valid signature of anything else the secret signs.
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(`call-ticket:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [use],
  )
}

export async function signCallTicket(secret: string, ticket: CallTicket): Promise<string> {
  const { workflowId, at } = ticket
  const payload = encoded(encoder.encode(JSON.stringify({ workflowId, at })))
  const signature = await crypto.subtle.sign(
    'HMAC',
    await keyOf(secret, 'sign'),
    encoder.encode(payload),
  )
  return `${payload}.${encoded(new Uint8Array(signature))}`
}

/** The ticket the app signed, or null for anything else. Compared in constant time. */
export async function readCallTicket(secret: string, text: string): Promise<CallTicket | null> {
  const [payload, signature, ...rest] = text.split('.')
  if (!payload || !signature || rest.length > 0) return null
  const mac = decoded(signature)
  const bytes = decoded(payload)
  if (!mac || !bytes) return null
  const ok = await crypto.subtle.verify(
    'HMAC',
    await keyOf(secret, 'verify'),
    mac,
    encoder.encode(payload),
  )
  if (!ok) return null
  try {
    const said = JSON.parse(new TextDecoder().decode(bytes)) as Partial<CallTicket> | null
    return said &&
      typeof said.workflowId === 'string' &&
      said.workflowId !== '' &&
      typeof said.at === 'number' &&
      Number.isSafeInteger(said.at)
      ? { workflowId: said.workflowId, at: said.at }
      : null
  } catch {
    return null
  }
}

/**
 * Whether a ticket handed back with a function's report says the app made that call: the app's own, for
 * this function, signed when the call began. Anything else counts for nothing.
 */
export async function isOwnCall(
  secret: string,
  text: string | null,
  workflowId: string,
  startedAt: number,
): Promise<boolean> {
  if (!text) return false
  const ticket = await readCallTicket(secret, text)
  if (!ticket || ticket.workflowId !== workflowId) return false
  return Math.abs(startedAt - ticket.at) <= CALL_TICKET_FRESH_MS
}
