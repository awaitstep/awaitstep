import type { MagicLinkMail } from '../types.js'
import type { EmailService } from './email.js'
import type { SendOptions } from './email-transport.js'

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
  send: ((data: MagicLinkMail, options?: SendOptions) => Promise<void>) | undefined
  /** The startup line saying where links go. */
  notice: { level: 'info' | 'warn'; message: string }
} {
  const { service, logLinks, logLink } = options
  if (service) {
    return {
      send: (data, options) => service.sendMagicLink(data, options),
      notice: { level: 'info', message: `Email: ${service.description}` },
    }
  }
  if (logLinks) {
    return {
      send: async (data) => logLink(`Magic link for ${data.email}: ${data.url}`),
      notice: {
        level: 'warn',
        message: 'No email service is set up. Sign-in and invite links are written to this log.',
      },
    }
  }
  return {
    send: undefined,
    notice: {
      level: 'warn',
      message:
        'No email service is set up, so the sign-in page offers no email link. Set LOG_EMAIL_LINKS=1 to write the links to this log.',
    },
  }
}
