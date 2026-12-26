import { createAppEmails, createEmailService, type EmailService } from '../lib/email.js'
import type { Logger } from '../lib/logger.js'
import { logEmailLinksFromEnv } from '../lib/magic-link-sender.js'

/** This install's mail: Resend when a key is set, and what the app sends through it. */
export function emailFromEnv(baseURL: string, logger: Logger) {
  // Where the web app is: invite links point there. The web server serves the
  // API too, so it is one origin unless set apart.
  const webUrl = process.env['WEB_URL'] || baseURL
  const resendApiKey = process.env['RESEND_API_KEY']
  const emailService: EmailService | null = resendApiKey
    ? createEmailService({
        apiKey: resendApiKey,
        fromAddress: process.env['RESEND_FROM_EMAIL'],
        appName: process.env['APP_NAME'],
        appUrl: webUrl,
      })
    : null
  const logLinks = logEmailLinksFromEnv(process.env['LOG_EMAIL_LINKS'], false)
  const emails = createAppEmails({
    webUrl,
    service: emailService,
    logLinks,
    log: (message) => logger.warn(message),
    // A link the flag asks to see is the point of its line: it is logged as is.
    logLink: (message) => logger.warnAsIs(message),
  })
  return { webUrl, logLinks, emailService, emails }
}
