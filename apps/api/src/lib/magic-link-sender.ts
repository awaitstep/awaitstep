import type { EmailService } from './email.js'

export type MagicLinkData = { email: string; url: string; token: string }

/**
 * Reads `LOG_EMAIL_LINKS`. `1` turns logging on and `0` turns it off; any
 * other value, or none, gives `fallback` (on for `pnpm dev`, off elsewhere).
 */
export function logEmailLinksFromEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === '1') return true
  if (value === '0') return false
  return fallback
}

/**
 * How sign-in links leave the server: mailed with a mail service, else
 * printed when `logLinks` asks for it (a link is a sign-in, and logs are not
 * a private place). With neither there is no sender at all: the magic-link
 * plugin isn't registered, the instance doesn't offer the email link
 * (`accountProvidersOf`), so the sign-in page shows no form that sends
 * nothing, and no one can unlink their last account counting on it.
 */
export function createMagicLinkSender(options: {
  service: EmailService | null
  logLinks: boolean
  /** A line whose link `logLinks` asks to see, logged as is. */
  logLink: (message: string) => void
}): {
  send: ((data: MagicLinkData) => Promise<void>) | undefined
  /** The startup line saying where links go. */
  notice: { level: 'info' | 'warn'; message: string }
} {
  const { service, logLinks, logLink } = options
  if (service) {
    return {
      send: (data) => service.sendMagicLink(data),
      notice: { level: 'info', message: 'Email: Resend configured' },
    }
  }
  if (logLinks) {
    return {
      send: async (data) => logLink(`Magic link for ${data.email}: ${data.url}`),
      notice: {
        level: 'warn',
        message: 'RESEND_API_KEY not set — magic link and invite emails will be logged to console',
      },
    }
  }
  return {
    send: undefined,
    notice: {
      level: 'warn',
      message:
        'RESEND_API_KEY not set — no email can be sent, so the sign-in page offers no email link (LOG_EMAIL_LINKS=1 logs the links instead)',
    },
  }
}
