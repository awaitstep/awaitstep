import { expect } from 'vitest'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { createApp } from '../../app.js'
import { createAuth } from '../../auth/config.js'
import { recordAccountEvent, recordSignIn } from '../../lib/audit.js'
import { AUDIT_ON } from './audit-switch.js'
import { secondStepCheck } from '../../lib/confirm-state.js'
import { createSqliteApp } from '../sqlite-app.js'

// better-auth itself and this API's routes on one real database, with one
// person signed in by email link and in one organization.

export const BASE = 'http://localhost:8080'
const LONG_AGO = '2026-01-01T00:00:00.000Z'

/** A browser's cookies: what each answer sets is sent with the next request. */
export function cookieJar() {
  const cookies = new Map<string, string>()
  return {
    keep(res: Response) {
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(';')
        const at = pair!.indexOf('=')
        const name = pair!.slice(0, at)
        const value = pair!.slice(at + 1)
        if (value === '' || /max-age=0/i.test(line)) cookies.delete(name)
        else cookies.set(name, value)
      }
    },
    /** The same cookies in another browser: what someone who took them holds. */
    copy() {
      const other = cookieJar()
      for (const [name, value] of cookies) other.set(name, value)
      return other
    },
    set: (name: string, value: string) => void cookies.set(name, value),
    header: () => [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
  }
}

export type CookieJar = ReturnType<typeof cookieJar>

/** The text a base32 string encodes: the app's link carries the secret that way. */
function base32Text(encoded: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const char of encoded.replace(/=+$/, '')) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0')
  }
  let text = ''
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    text += String.fromCharCode(Number.parseInt(bits.slice(i, i + 8), 2))
  }
  return text
}

export const wrongCode = (right: string) => (right === '000000' ? '111111' : '000000')

export async function setUpSecondStep(email = 'ama@acme.test') {
  const h = createSqliteApp()
  let token = ''
  const auth = createAuth({
    baseURL: BASE,
    secret: 'x'.repeat(40),
    database: drizzleAdapter(h.db, { provider: 'sqlite', schema: h.schema }),
    rateLimit: false,
    sendMagicLink: async (data) => {
      token = data.token
    },
    onSessionCreated: (session) => recordSignIn(h.adapter, AUDIT_ON, session),
    onAccountEvent: (event) => recordAccountEvent(h.adapter, AUDIT_ON, event),
    secondStepCheck: (session, windowMs) =>
      secondStepCheck(h.adapter, session, undefined, windowMs),
  })
  const app = createApp({ db: h.adapter, auth, corsOrigin: BASE, isDev: true, emails: h.emails })

  /** Signs in by email link in a browser of its own. */
  async function signIn() {
    const jar = cookieJar()
    await auth.api.signInMagicLink({ body: { email }, headers: new Headers() })
    const res = await auth.handler(
      new Request(`${BASE}/api/auth/magic-link/verify?token=${token}&callbackURL=/`),
    )
    jar.keep(res)
    return { status: res.status, jar }
  }

  /** A request from the browser `jar` belongs to. */
  async function callAs(jar: CookieJar, path: string, init: { method?: string; body?: unknown }) {
    const res = await app.request(path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { cookie: jar.header(), origin: BASE, 'content-type': 'application/json' },
      ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
    })
    jar.keep(res)
    return res
  }

  const first = await signIn()
  // In one organization: a person's own account events are logged in each of theirs.
  const [row] = await h.db.select({ id: h.schema.user.id }).from(h.schema.user)
  await h.seed.org('org-acme', 'Acme', 'acme')
  await h.seed.member(row!.id, 'org-acme', 'owner')

  /** A request as the signed-in person. */
  const call = (path: string, init: { method?: string; body?: unknown } = {}) =>
    callAs(first.jar, path, init)

  /** Starts the authenticator; answers a way to read the app's current code. */
  async function startAuthenticator() {
    const res = await call('/api/auth/two-factor/enable', { body: {} })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { totpURI: string; backupCodes: string[] }
    const secret = base32Text(new URL(body.totpURI).searchParams.get('secret')!)
    const codeNow = async () => (await auth.api.generateTOTP({ body: { secret } })).code
    return { ...body, codeNow }
  }

  async function turnOnAuthenticator() {
    const started = await startAuthenticator()
    const res = await call('/api/account/confirm', { body: { code: await started.codeNow() } })
    expect(res.status).toBe(200)
    return started
  }

  /** Confirms this session with the app's current code. */
  async function confirmWithApp(started: { codeNow: () => Promise<string> }) {
    const res = await call('/api/account/confirm', { body: { code: await started.codeNow() } })
    expect(res.status).toBe(200)
  }

  /** As if the last confirmation were long ago. */
  async function forgetConfirmation() {
    await h.db.update(h.schema.session).set({ confirmedAt: LONG_AGO })
  }

  /** As if every session last confirmed this many seconds ago. */
  async function confirmedSecondsAgo(seconds: number) {
    await h.db
      .update(h.schema.session)
      .set({ confirmedAt: new Date(Date.now() - seconds * 1000).toISOString() })
  }

  /** As if every session signed in long ago. */
  async function ageSessions() {
    await h.db.update(h.schema.session).set({ createdAt: LONG_AGO })
  }

  /** The Profile page's person and the second-step section, read as the pages read them. */
  const account = async () => ({
    person: ((await (await call('/api/account/page/profile')).json()) as { person: { id: string } })
      .person,
    secondStep: (await (await call('/api/account/page/second-step')).json()) as {
      authenticator: boolean
      passkeys: { id: string; name: string | null; createdAt: string | null }[]
    },
  })

  async function auditEvents() {
    const rows = await h.db.select({ event: h.schema.auditEvents.event }).from(h.schema.auditEvents)
    return rows.map((r) => r.event)
  }

  return {
    h,
    app,
    auth,
    userId: row!.id,
    jar: first.jar,
    call,
    callAs,
    signIn,
    startAuthenticator,
    turnOnAuthenticator,
    confirmWithApp,
    forgetConfirmation,
    confirmedSecondsAgo,
    ageSessions,
    account,
    auditEvents,
  }
}

export type SecondStepApp = Awaited<ReturnType<typeof setUpSecondStep>>
