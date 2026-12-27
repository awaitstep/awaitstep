import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'
import nodemailer, { type SendMailOptions } from 'nodemailer'
import type { EmailTransport } from '../lib/email-transport.js'

/** A mail server, as `SMTP_*` names it. */
export interface SmtpSettings {
  host: string
  port: number
  from: string
  auth?: { user: string; pass: string }
}

/** The ports where the connection is encrypted from its first byte; others upgrade with STARTTLS. */
const TLS_PORTS = new Set([465, 2465])

/** `a@b.com`, or a name and `<a@b.com>`; a name with a comma needs quotes. */
const SENDER = /^(?:(?:"[^"]*"\s*|[^<>",;]*)<[^\s<>@",;]+@[^\s<>@",;]+>|[^\s<>@",;]+@[^\s<>@",;]+)$/

/**
 * The mail server the environment names, or null when `SMTP_HOST` is unset.
 * Half a setup throws: the install would start and send nothing.
 */
export function smtpSettingsFromEnv(env: Record<string, string | undefined>): SmtpSettings | null {
  const host = env['SMTP_HOST']?.trim()
  if (!host) return null
  if (/[\s/@[\]]|^[^:]*:\d*$/.test(host)) {
    const port = /:\d+$/.test(host) ? ' Put the port in SMTP_PORT.' : ''
    // An address with a sign-in in it, `user:password@host`, is not repeated.
    const given = host.includes('@') ? '' : `, not "${host}"`
    throw new Error(
      `SMTP_HOST must be only the server's name, such as smtp.example.com${given}.${port}`,
    )
  }
  const from = env['SMTP_FROM']?.trim()
  if (!from) {
    throw new Error('SMTP_HOST needs SMTP_FROM, the address emails are sent from.')
  }
  if (!SENDER.test(from)) {
    throw new Error(
      `SMTP_FROM must hold an email address, such as AwaitStep <noreply@example.com>, not "${from}".`,
    )
  }
  const written = env['SMTP_PORT']?.trim() || '587'
  const port = Number(written)
  if (!/^\d+$/.test(written) || port < 1 || port > 65535) {
    throw new Error(`SMTP_PORT must be a number from 1 to 65535, not "${written}".`)
  }
  const user = env['SMTP_USER']?.trim()
  const pass = env['SMTP_PASSWORD']
  if (Boolean(user) !== Boolean(pass)) {
    throw new Error('Set both SMTP_USER and SMTP_PASSWORD, or neither.')
  }
  return { host, port, from, ...(user && pass && { auth: { user, pass } }) }
}

/** The server's own answer when it gave one, else what went wrong on the way there. */
function reasonOf(error: unknown, auth: SmtpSettings['auth']): string {
  const reason = error instanceof Error ? error.message : String(error)
  if (!auth) return reason
  // Some servers repeat the sign-in command in their refusal, and it holds the password.
  const base64 = (text: string) => Buffer.from(text).toString('base64')
  return [base64(`\0${auth.user}\0${auth.pass}`), base64(auth.pass), auth.pass].reduce(
    (text, secret) => text.replaceAll(secret, '***'),
    reason,
  )
}

/** A 5xx answer is final. A 4xx, a timeout or a lost connection may pass. */
function isFinal(error: unknown): boolean {
  const code = (error as { responseCode?: unknown } | null)?.responseCode
  return typeof code === 'number' && code >= 500
}

/** A 4xx answer: the server turned this down for now, as one with a limit on connections does. */
function isPassing(error: unknown): boolean {
  const code = (error as { responseCode?: unknown } | null)?.responseCode
  return typeof code === 'number' && code >= 400 && code < 500
}

export interface SmtpLimits {
  /** How long a send may take, waiting for a free connection included. Below what an alert waits. */
  answerMs: number
  /** How long one that carries on after its request was answered keeps trying. */
  lateMs: number
  /** The wait before the first try again; it doubles each time. */
  retryMs: number
}

const LIMITS: SmtpLimits = { answerMs: 8_000, lateMs: 60_000, retryMs: 1_000 }

/** Email through a mail server. Node only: it holds sockets open between emails. */
export function createSmtpTransport(
  settings: SmtpSettings,
  /** Told why an email to several people wasn't taken, which its outcome doesn't say. */
  log: (message: string) => void,
  limits: SmtpLimits = LIMITS,
): EmailTransport {
  const { host, port, from, auth } = settings
  const secure = TLS_PORTS.has(port)
  const domain = /@([^\s>]+)/.exec(from)?.[1] ?? host
  const mailer = nodemailer.createTransport({
    pool: true,
    // Every web worker has its own pool, and many servers allow only a few connections.
    maxConnections: 2,
    host,
    port,
    secure,
    // A password never leaves unencrypted. A relay that asks for none may have no TLS at all.
    ...(auth && { auth, requireTLS: !secure }),
    connectionTimeout: limits.answerMs,
    greetingTimeout: limits.answerMs,
    // For a server that is slow to take a text it has: until then `deliver` keeps the time.
    socketTimeout: 60_000,
    // Everything sent is text the app rendered: nothing in it may name a file or an address to read.
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  // An idle connection the server drops is not an email that failed: the pool opens another.
  mailer.on('error', () => {})
  // The text of each email on its way, which is read only once the server asks for it.
  const texts = new WeakMap<AbortSignal, Readable>()
  mailer.use('stream', (mail, done) => {
    const { signal } = mail.data
    mail.message.processFunc((text) => {
      if (signal) texts.set(signal as AbortSignal, text)
      return text
    })
    done()
  })

  /**
   * One try, stopped at the limit, so an email reported as not sent can't
   * still arrive. One whose text the server already has can't be taken back:
   * it counts as sent, and `onLate` hears if the server refuses it after all.
   */
  async function deliver(
    message: SendMailOptions,
    limitMs: number,
    onLate: (error: unknown) => void,
  ): Promise<string[]> {
    const stop = new AbortController()
    const sending = mailer.sendMail({ from, ...message, signal: stop.signal })
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<string[]>((resolve, reject) => {
      timer = setTimeout(() => {
        if (texts.get(stop.signal)?.readableEnded) {
          sending.catch(onLate)
          return resolve([])
        }
        reject(new Error('it took too long to answer'))
        stop.abort()
      }, limitMs)
    })
    try {
      return await Promise.race([sending.then(({ rejected }) => rejected.map(String)), limit])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Tries until the server takes it, refuses it for good, or the time is up. */
  async function sendOne(
    message: SendMailOptions,
    limitMs: number,
    onLate: (error: unknown) => void,
  ): Promise<void> {
    const end = Date.now() + limitMs
    for (let wait = limits.retryMs; ; wait *= 2) {
      try {
        await deliver(message, end - Date.now(), onLate)
        return
      } catch (error) {
        if (!isPassing(error) || Date.now() + wait >= end) throw refusal(error)
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }
  }

  const refusal = (error: unknown) =>
    new Error(`The mail server didn't accept the email: ${reasonOf(error, auth)}`)

  return {
    name: `mail server ${host}:${port}`,
    async send(to, { subject, html, text }, { onLate } = {}) {
      const message = { to: { name: '', address: to }, subject, html, text }
      if (!onLate) {
        return sendOne(message, limits.answerMs, (error) => log(refusal(error).message))
      }
      const late = (error: unknown) => onLate(refusal(error))
      const sending = sendOne(message, limits.lateMs, late)
      let answered = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const patience = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          answered = true
          resolve()
        }, limits.answerMs)
      })
      sending.catch((error: unknown) => answered && onLate(error))
      return Promise.race([sending, patience]).finally(() => clearTimeout(timer))
    },
    /**
     * One email with every address on the envelope only, so the server takes
     * it once and a second try can't reach some people twice. A server that
     * refuses a few of the addresses still delivers to the others.
     */
    async sendEach(to, { subject, html, text }, { idempotencyKey }) {
      const id = createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)
      const notTaken = (error: unknown) =>
        log(
          `The mail server didn't accept an email to ${to.length} addresses: ${reasonOf(error, auth)}`,
        )
      try {
        const rejected = await deliver(
          {
            to: 'undisclosed-recipients:;',
            envelope: { from, to: [...to] },
            messageId: `<${id}@${domain}>`,
            subject,
            html,
            text,
          },
          limits.answerMs,
          notTaken,
        )
        if (rejected.length > 0) {
          log(
            `The mail server refused ${rejected.length} of the ${to.length} addresses of an email`,
          )
        }
        return 'sent'
      } catch (error) {
        notTaken(error)
        return isFinal(error) ? 'refused' : 'unavailable'
      }
    },
    async check() {
      // Without the cause: it may hold what `reasonOf` takes out.
      await mailer.verify().catch((error: unknown) => {
        throw new Error(reasonOf(error, auth))
      })
    },
  }
}
