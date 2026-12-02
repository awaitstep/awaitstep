import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { CONFIRM_REQUIRED } from '@awaitstep/ir'
import {
  BASE,
  cookieJar,
  setUpSecondStep,
  type CookieJar,
  type SecondStepApp,
} from './fixtures/second-step-app.js'
import { softwarePasskey, type SoftwarePasskey } from './fixtures/software-passkey.js'

// Passkeys through better-auth's own endpoints, answered by a passkey in
// software: adding one, signing in with it, and confirming with it.

async function addPasskey(t: SecondStepApp, passkey: SoftwarePasskey, name = 'Laptop') {
  const options = await t.call('/api/auth/passkey/generate-register-options')
  if (options.status !== 200) return options
  return t.call('/api/auth/passkey/verify-registration', {
    body: { response: passkey.register(await options.json()), name },
  })
}

/** The passkey prompt answered in the browser `jar` belongs to. */
async function usePasskey(t: SecondStepApp, jar: CookieJar, passkey: SoftwarePasskey) {
  const options = await t.callAs(jar, '/api/auth/passkey/generate-authenticate-options', {})
  expect(options.status).toBe(200)
  return t.callAs(jar, '/api/auth/passkey/verify-authentication', {
    body: { response: passkey.assert(await options.json()) },
  })
}

const sessionsOf = (t: SecondStepApp) =>
  t.h.db
    .select({ id: t.h.schema.session.id })
    .from(t.h.schema.session)
    .where(eq(t.h.schema.session.userId, t.userId))

describe('adding a passkey', () => {
  it('lists it on the account without its key, and logs it', async () => {
    const t = await setUpSecondStep()
    const added = await addPasskey(t, softwarePasskey(BASE))
    expect(added.status).toBe(200)
    const answer = await added.json()
    expect(Object.keys(answer).sort()).toEqual(['createdAt', 'id', 'name'])

    const { secondStep } = await t.account()
    expect(secondStep.passkeys).toEqual([
      { id: answer.id, name: 'Laptop', createdAt: expect.any(String) },
    ])
    expect(await t.auditEvents()).toContain('account.passkey_add')
  })

  it('refuses a device that did not check the person', async () => {
    const t = await setUpSecondStep()
    const added = await addPasskey(t, softwarePasskey(BASE, { verifiesUser: false }))
    expect(added.status).toBe(400)
    expect((await t.account()).secondStep.passkeys).toEqual([])
  })

  it('refuses an answer from another site', async () => {
    const t = await setUpSecondStep()
    const added = await addPasskey(t, softwarePasskey('http://localhost:9999'))
    expect(added.status).toBe(400)
    expect((await t.account()).secondStep.passkeys).toEqual([])
  })

  // QA: adding one used to confirm the session, so removing it again, or any
  // other sensitive change, went through unasked for the next ten minutes.
  it('is not itself a confirmation: the next sensitive change is asked about', async () => {
    const t = await setUpSecondStep()
    await addPasskey(t, softwarePasskey(BASE))
    const asked = await t.call('/api/account/export', { method: 'POST' })
    expect(asked.status).toBe(403)
    expect((await asked.json()).code).toBe(CONFIRM_REQUIRED)
  })

  it('asks someone who already has one to confirm before adding another', async () => {
    const t = await setUpSecondStep()
    await addPasskey(t, softwarePasskey(BASE))
    await t.forgetConfirmation()
    const second = await addPasskey(t, softwarePasskey(BASE), 'Phone')
    expect(second.status).toBe(403)
    expect((await second.json()).code).toBe(CONFIRM_REQUIRED)
    expect((await t.account()).secondStep.passkeys).toHaveLength(1)
  })

  it('is renamed and removed, the removal only after confirming', async () => {
    const t = await setUpSecondStep()
    const passkey = softwarePasskey(BASE)
    const { id } = await (await addPasskey(t, passkey)).json()

    const renamed = await t.call('/api/auth/passkey/update-passkey', {
      body: { id, name: 'Work laptop' },
    })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toEqual({ id, name: 'Work laptop', createdAt: expect.any(String) })

    await t.forgetConfirmation()
    const asked = await t.call('/api/auth/passkey/delete-passkey', { body: { id } })
    expect(asked.status).toBe(403)

    expect((await usePasskey(t, t.jar, passkey)).status).toBe(200)
    const removed = await t.call('/api/auth/passkey/delete-passkey', { body: { id } })
    expect(removed.status).toBe(200)
    expect((await t.account()).secondStep.passkeys).toEqual([])
    expect(await t.auditEvents()).toContain('account.passkey_remove')
    // With nothing left to confirm with, nothing is asked.
    await t.forgetConfirmation()
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)
  })
})

describe('a passkey’s name', () => {
  it.each([
    ['empty', ' '],
    ['too long', 'x'.repeat(61)],
    ['a direction override', 'Laptop\u202Egpj.exe'],
    ['not text', 5],
  ])('is refused when %s, on adding and on renaming', async (_, name) => {
    const t = await setUpSecondStep()
    const refused = await addPasskey(t, softwarePasskey(BASE), name as string)
    expect(refused.status).toBe(400)
    expect((await t.account()).secondStep.passkeys).toEqual([])

    const { id } = await (await addPasskey(t, softwarePasskey(BASE))).json()
    const renamed = await t.call('/api/auth/passkey/update-passkey', { body: { id, name } })
    expect(renamed.status).toBe(400)
    expect((await t.account()).secondStep.passkeys[0].name).toBe('Laptop')
  })

  it('is refused in the options request too', async () => {
    const t = await setUpSecondStep()
    const name = encodeURIComponent('x'.repeat(61))
    const res = await t.call(`/api/auth/passkey/generate-register-options?name=${name}`)
    expect(res.status).toBe(400)
  })
})

describe('adding a passkey', () => {
  it('swaps the session, so a copy of the old cookie is signed out', async () => {
    const t = await setUpSecondStep()
    const taken = t.jar.copy()
    expect((await addPasskey(t, softwarePasskey(BASE))).status).toBe(200)

    expect((await t.call('/api/account/page/profile')).status).toBe(200)
    expect((await t.callAs(taken, '/api/account/page/profile', {})).status).toBe(401)
  })

  // Security review: the plugin's own `createSession` left the old session
  // alive beside a new one that looked like a sign-in.
  it('refuses to start a second session while adding one', async () => {
    const t = await setUpSecondStep()
    const options = await t.call('/api/auth/passkey/generate-register-options')
    const res = await t.call('/api/auth/passkey/verify-registration', {
      body: { response: softwarePasskey(BASE).register(await options.json()), createSession: true },
    })
    expect(res.status).toBe(400)
    expect(await sessionsOf(t)).toHaveLength(1)
  })
})

describe('a passkey and the authenticator app together', () => {
  it('stays confirmed through turning the app off', async () => {
    const t = await setUpSecondStep()
    await t.confirmWithApp(await t.turnOnAuthenticator())
    const { id } = await (await addPasskey(t, softwarePasskey(BASE))).json()

    expect((await t.call('/api/auth/two-factor/disable', { body: {} })).status).toBe(200)
    // The swapped-in session is as confirmed as the one it replaced.
    const removed = await t.call('/api/auth/passkey/delete-passkey', { body: { id } })
    expect(removed.status).toBe(200)
  })

  it('finishes a registration whose confirmation ran out during the device prompt', async () => {
    const t = await setUpSecondStep()
    const first = softwarePasskey(BASE)
    await addPasskey(t, first)
    expect((await usePasskey(t, t.jar, first)).status).toBe(200)
    const second = softwarePasskey(BASE)
    const options = await t.call('/api/auth/passkey/generate-register-options')
    expect(options.status).toBe(200)

    await t.forgetConfirmation()
    const added = await t.call('/api/auth/passkey/verify-registration', {
      body: { response: second.register(await options.json()), name: 'Phone' },
    })
    expect(added.status).toBe(200)
    expect((await t.account()).secondStep.passkeys).toHaveLength(2)
  })
})

describe('signing in with a passkey', () => {
  it('answers no session token, client address or confirmation time', async () => {
    const t = await setUpSecondStep()
    const passkey = softwarePasskey(BASE)
    await addPasskey(t, passkey)

    const signedIn = await usePasskey(t, cookieJar(), passkey)
    expect(signedIn.status).toBe(200)
    const body = (await signedIn.json()) as { session: Record<string, unknown> }
    expect(body.session['id']).toEqual(expect.any(String))
    expect(body.session).not.toHaveProperty('token')
    expect(body.session).not.toHaveProperty('ipAddress')
    expect(body.session).not.toHaveProperty('confirmedAt')
  })

  it('is a full sign-in from a browser with no session, already confirmed', async () => {
    const t = await setUpSecondStep()
    const passkey = softwarePasskey(BASE)
    await addPasskey(t, passkey)
    const before = (await t.auditEvents()).filter((e) => e === 'signin').length

    const browser = cookieJar()
    const signedIn = await usePasskey(t, browser, passkey)
    expect(signedIn.status).toBe(200)
    expect(browser.header()).toContain('session_token')
    expect(await sessionsOf(t)).toHaveLength(2)
    expect((await t.auditEvents()).filter((e) => e === 'signin')).toHaveLength(before + 1)

    const exported = await t.callAs(browser, '/api/account/export', { method: 'POST' })
    expect(exported.status).toBe(200)
  })

  it('never asks for a code, even with an authenticator app on', async () => {
    const t = await setUpSecondStep()
    const passkey = softwarePasskey(BASE)
    await t.confirmWithApp(await t.turnOnAuthenticator())
    await addPasskey(t, passkey)

    const browser = cookieJar()
    const signedIn = await usePasskey(t, browser, passkey)
    expect(signedIn.status).toBe(200)
    expect((await t.callAs(browser, '/api/account/page/profile', {})).status).toBe(200)
  })

  it('refuses a passkey nobody added', async () => {
    const t = await setUpSecondStep()
    await addPasskey(t, softwarePasskey(BASE))
    const browser = cookieJar()
    const refused = await usePasskey(t, browser, softwarePasskey(BASE))
    expect(refused.status).toBe(401)
    expect(browser.header()).not.toContain('session_token')
  })

  it('refuses an added passkey whose device did not check the person', async () => {
    const t = await setUpSecondStep()
    const passkey = softwarePasskey(BASE)
    await addPasskey(t, passkey)
    const unchecked = { ...passkey, assert: softwarePasskey(BASE, { verifiesUser: false }).assert }
    const browser = cookieJar()
    expect((await usePasskey(t, browser, unchecked)).status).not.toBe(200)
    expect(browser.header()).not.toContain('session_token')
  })
})

describe('confirming with a passkey', () => {
  it('swaps the session for a confirmed one: no second session, no sign-in logged', async () => {
    const t = await setUpSecondStep()
    const passkey = softwarePasskey(BASE)
    await addPasskey(t, passkey)
    await t.forgetConfirmation()
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(403)
    const signIns = (await t.auditEvents()).filter((e) => e === 'signin').length

    expect((await usePasskey(t, t.jar, passkey)).status).toBe(200)

    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)
    expect(await sessionsOf(t)).toHaveLength(1)
    expect((await t.auditEvents()).filter((e) => e === 'signin')).toHaveLength(signIns)
  })
})
