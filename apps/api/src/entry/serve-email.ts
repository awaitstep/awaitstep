import { createAppEmails, createEmailService, type EmailService } from '../lib/email.js'
import { createResendTransport, type EmailTransport } from '../lib/email-transport.js'
import type { Logger } from '../lib/logger.js'
import { logEmailLinksFromEnv } from '../lib/magic-link-sender.js'
import { createSmtpTransport, smtpSettingsFromEnv } from './smtp-transport.js'

/**
 * What carries this install's mail: its own mail server when `SMTP_HOST` is
 * set, else Resend when a key is, else nothing.
 */
export function emailTransportFromEnv(
  env: Record<string, string | undefined>,
  log: (message: string) => void,
): EmailTransport | null {
  const apiKey = env['RESEND_API_KEY']
  const smtp = smtpSettingsFromEnv(env)
  if (smtp) {
    const transport = createSmtpTransport(smtp, log)
    if (!apiKey) return transport
    return { ...transport, note: 'RESEND_API_KEY is also set, but not used' }
  }
  return apiKey ? createResendTransport({ apiKey, fromAddress: env['RESEND_FROM_EMAIL'] }) : null
}

/** Warns when the mail server can't be used. Not waited for: that is no reason to start later. */
export function checkEmail(transport: EmailTransport | null, logger: Logger): void {
  transport?.check?.().catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error)
    logger.warn(`Email: couldn't use ${transport.name}: ${reason}`)
  })
}

/** This install's mail, and what the app sends through it. */
export function emailFromEnv(baseURL: string, logger: Logger) {
  // Where the web app is: invite links point there. The web server serves the
  // API too, so it is one origin unless set apart.
  const webUrl = process.env['WEB_URL'] || baseURL
  const transport = emailTransportFromEnv(process.env, (message) => logger.warn(message))
  const emailService: EmailService | null = transport
    ? createEmailService({
        transport,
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
  return { webUrl, logLinks, transport, emailService, emails }
}
