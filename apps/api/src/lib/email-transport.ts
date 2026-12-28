import { Resend } from 'resend'
import type { RenderedEmail } from '../types.js'

/** What becomes of an email to several people: `refused` when trying again can't help. */
export type SendOutcome = 'sent' | 'refused' | 'unavailable'

export interface SendOptions {
  /**
   * Given this, a transport that outlives the request may return while it
   * still tries, and says here if the email wasn't taken in the end.
   */
  onLate?: (error: unknown) => void
}

/** How rendered email leaves the server. The words and links are the email service's. */
export interface EmailTransport {
  /** What the log calls it, after "Email: ". */
  readonly name: string
  /** Something else the startup line should say about it. */
  readonly note?: string
  /** Sends one email. Throws, with the reason, when it wasn't taken. */
  send(to: string, email: RenderedEmail, options?: SendOptions): Promise<void>
  /**
   * The same email to each address, which sees no other, as one request.
   * `idempotencyKey` is the same at every try of the same email.
   */
  sendEach(
    to: readonly string[],
    email: RenderedEmail,
    options: { idempotencyKey: string },
  ): Promise<SendOutcome>
  /** Whether the service can be reached with these settings; throws with the reason. */
  check?(): Promise<void>
}

/** Email through Resend's API. */
export function createResendTransport(options: {
  apiKey: string
  fromAddress?: string
}): EmailTransport {
  const resend = new Resend(options.apiKey)
  const from = options.fromAddress || 'AwaitStep <noreply@awaitstep.dev>'
  return {
    name: 'Resend',
    // Resend answers an error, it does not throw one.
    async send(to, email) {
      const { error } = await resend.emails.send({ from, to, ...email })
      if (error) throw new Error(`Resend didn't accept the email: ${error.message}`)
    },
    async sendEach(to, email, { idempotencyKey }) {
      const { error } = await resend.batch.send(
        to.map((address) => ({ from, to: address, ...email })),
        { idempotencyKey },
      )
      if (!error) return 'sent'
      const status = error.statusCode
      return status === null || status === 429 || status >= 500 ? 'unavailable' : 'refused'
    },
  }
}
