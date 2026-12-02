import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { CONFIRM_REQUIRED } from '@awaitstep/ir'
import { setUpSecondStep as setUp, wrongCode } from './fixtures/second-step-app.js'

// The authenticator app and the confirm step, through better-auth itself and
// this API's routes on a real database. Passkeys have their own file.

describe('the authenticator app', () => {
  it('is on only after the first right code, and never asked at sign-in', async () => {
    const t = await setUp()
    const started = await t.startAuthenticator()
    expect(started.backupCodes).toHaveLength(8)
    expect((await t.account()).secondStep.authenticator).toBe(false)

    const wrong = await t.call('/api/account/confirm', {
      body: { code: wrongCode(await started.codeNow()) },
    })
    expect(wrong.status).toBe(400)
    expect(await wrong.json()).toEqual({ error: 'That code isn’t right' })
    expect((await t.account()).secondStep.authenticator).toBe(false)

    const right = await t.call('/api/account/confirm', { body: { code: await started.codeNow() } })
    expect(right.status).toBe(200)
    expect((await t.account()).secondStep.authenticator).toBe(true)
    expect(await t.auditEvents()).toContain('account.authenticator_on')

    // Signing in again by link is a full sign-in: no code is asked.
    const again = await t.signIn()
    expect(again.status).toBe(302)
    expect(again.jar.header()).toContain('session_token')
  })

  it('never sends the secret, the recovery codes or a session field about confirming', async () => {
    const t = await setUp()
    await t.turnOnAuthenticator()
    const body = JSON.stringify(await t.account())
    expect(body).not.toMatch(/secret|backupCodes|publicKey/i)
    const session = await (await t.call('/api/auth/get-session')).text()
    expect(session).not.toMatch(/confirmedAt/)
  })

  it.each([
    ['/api/auth/two-factor/verify-totp', { code: '123456' }],
    ['/api/auth/two-factor/verify-backup-code', { code: 'aaaaa-bbbbb' }],
    ['/api/auth/two-factor/get-totp-uri', {}],
    ['/api/auth/two-factor/send-otp', {}],
    ['/api/auth/two-factor/verify-otp', { code: '123456' }],
  ])('closes %s to the browser', async (path, body) => {
    const t = await setUp()
    await t.turnOnAuthenticator()
    expect((await t.call(path, { body })).status).toBe(403)
  })

  it('closes the passkey list that carries public keys', async () => {
    const t = await setUp()
    expect((await t.call('/api/auth/passkey/list-user-passkeys')).status).toBe(403)
  })
})

describe('confirming before a sensitive change', () => {
  it('asks nobody without a second step', async () => {
    const t = await setUp()
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)
  })

  it('asks once, lets the change through after a right code, and not again for a while', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    // QA: turning it on used to count as a confirmation, so turning it off
    // again or making new recovery codes went through unasked.
    const asked = await t.call('/api/account/export', { method: 'POST' })
    expect(asked.status).toBe(403)
    expect(await asked.json()).toEqual({
      error: 'Confirm it’s you first',
      code: CONFIRM_REQUIRED,
      ways: { authenticator: true, passkey: false },
    })

    const confirmed = await t.call('/api/account/confirm', {
      body: { code: await started.codeNow() },
    })
    expect(confirmed.status).toBe(200)
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)
    expect((await t.call('/api/account/sessions?scope=others', { method: 'DELETE' })).status).toBe(
      200,
    )
  })

  it.each([
    ['/api/auth/two-factor/disable', {}],
    ['/api/auth/two-factor/enable', {}],
    ['/api/auth/passkey/generate-register-options', undefined],
    ['/api/auth/passkey/delete-passkey', { id: 'p-1' }],
    ['/api/auth/unlink-account', { providerId: 'github' }],
    ['/api/auth/delete-user', {}],
    ['/api/auth/organization/delete', { organizationId: 'org-1' }],
  ])('asks before better-auth’s own %s', async (path, body) => {
    const t = await setUp()
    await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    const res = await t.call(path, body === undefined ? {} : { body })
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe(CONFIRM_REQUIRED)
  })

  // Setting the app up confirms the session; what can't be undone, and taking
  // a way to confirm away, ask anyway.
  it.each([
    ['/api/auth/delete-user', {}],
    ['/api/auth/organization/delete', { organizationId: 'org-1' }],
    ['/api/auth/two-factor/disable', {}],
    ['/api/auth/passkey/delete-passkey', { id: 'p-1' }],
  ])(
    'asks for %s two minutes after a confirmation, when other changes pass',
    async (path, body) => {
      const t = await setUp()
      await t.turnOnAuthenticator()
      await t.confirmedSecondsAgo(120)
      const res = await t.call(path, { body })
      expect(res.status).toBe(403)
      expect((await res.json()).code).toBe(CONFIRM_REQUIRED)
      const other = await t.call('/api/auth/unlink-account', { body: { providerId: 'github' } })
      expect((await other.json()).code).not.toBe(CONFIRM_REQUIRED)
    },
  )

  // Security review: turning the authenticator off used to stamp the session
  // it swaps in as confirmed, whoever asked and whatever they had.
  it('asks before turning the authenticator off straight after turning it on', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    const off = await t.call('/api/auth/two-factor/disable', { body: {} })
    expect(off.status).toBe(403)
    expect((await off.json()).code).toBe(CONFIRM_REQUIRED)
    await t.confirmWithApp(started)
    expect((await t.call('/api/auth/two-factor/disable', { body: {} })).status).toBe(200)
  })

  it('refuses to turn off an authenticator that isn’t on, and confirms nothing', async () => {
    const t = await setUp()
    await t.ageSessions()
    const off = await t.call('/api/auth/two-factor/disable', { body: {} })
    expect(off.status).toBe(400)
    const add = await t.call('/api/auth/two-factor/enable', { body: {} })
    expect(add.status).toBe(403)
    expect((await add.json()).code).toBe('SIGN_IN_AGAIN')
  })

  it('turning the authenticator off keeps the old confirmation, not a new one', async () => {
    const t = await setUp()
    await t.turnOnAuthenticator()
    await t.confirmedSecondsAgo(30)
    const off = await t.call('/api/auth/two-factor/disable', { body: {} })
    expect(off.status).toBe(200)
    const rows = await t.h.db
      .select({ at: t.h.schema.session.confirmedAt })
      .from(t.h.schema.session)
    expect(rows).toHaveLength(1)
    expect(Date.now() - Date.parse(rows[0]!.at!)).toBeGreaterThan(25_000)
  })

  it('lets the delete through right after confirming for it', async () => {
    const t = await setUp()
    await t.turnOnAuthenticator()
    await t.confirmedSecondsAgo(5)
    const res = await t.call('/api/auth/delete-user', { body: {} })
    expect((await res.json()).code).not.toBe(CONFIRM_REQUIRED)
  })

  it('asks a session that never confirmed, even while another of theirs has', async () => {
    const t = await setUp()
    await t.confirmWithApp(await t.turnOnAuthenticator())
    const other = await t.signIn()
    const asked = await t.callAs(other.jar, '/api/account/export', { method: 'POST' })
    expect(asked.status).toBe(403)
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)
  })

  it('turns the authenticator off after confirming, and then asks no more', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    await t.call('/api/account/confirm', { body: { code: await started.codeNow() } })

    const off = await t.call('/api/auth/two-factor/disable', { body: {} })
    expect(off.status).toBe(200)
    expect((await t.account()).secondStep.authenticator).toBe(false)
    expect(await t.auditEvents()).toContain('account.authenticator_off')

    await t.forgetConfirmation()
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)
  })

  it('records only real sign-ins, not the session swapped when the app is turned on or off', async () => {
    const t = await setUp()
    const person = (await t.account()).person.id
    await t.turnOnAuthenticator()
    await t.call('/api/auth/two-factor/disable', { body: {} })
    const sessions = await t.h.db
      .select({ id: t.h.schema.session.id })
      .from(t.h.schema.session)
      .where(eq(t.h.schema.session.userId, person))
    expect(sessions).toHaveLength(1)
  })
})

describe('wrong codes', () => {
  it('lock after five in a row, and a right code is refused while locked', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    for (let i = 0; i < 4; i++) {
      const res = await t.call('/api/account/confirm', {
        body: { code: wrongCode(await started.codeNow()) },
      })
      expect(res.status, `wrong code ${i + 1}`).toBe(400)
    }
    const fifth = await t.call('/api/account/confirm', {
      body: { code: wrongCode(await started.codeNow()) },
    })
    expect(fifth.status).toBe(429)
    expect((await fifth.json()).error).toMatch(/Too many wrong codes. Try again in 15 minutes/)

    const right = await t.call('/api/account/confirm', { body: { code: await started.codeNow() } })
    expect(right.status).toBe(429)
    // Still signed in, still asked.
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(403)
  })
})

describe('a copy of the session cookie, taken before confirming', () => {
  it('is signed out by the confirmation, so it never becomes a confirmed session', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    const taken = t.jar.copy()

    const confirmed = await t.call('/api/account/confirm', {
      body: { code: await started.codeNow() },
    })
    expect(confirmed.status).toBe(200)
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)

    const off = await t.callAs(taken, '/api/auth/two-factor/disable', { body: {} })
    expect(off.status).toBe(401)
    expect((await t.callAs(taken, '/api/account/page/profile', {})).status).toBe(401)
  })

  it('is signed out by a recovery code too, and no sign-in is recorded for the swap', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    const taken = t.jar.copy()
    const signIns = async () => (await t.auditEvents()).filter((e) => e === 'account.sign_in')
    const before = (await signIns()).length

    const confirmed = await t.call('/api/account/confirm', {
      body: { code: started.backupCodes[1] },
    })
    expect(confirmed.status).toBe(200)
    expect((await t.callAs(taken, '/api/account/page/profile', {})).status).toBe(401)
    expect((await signIns()).length).toBe(before)
  })

  it('can always be signed out by its owner, even while codes are locked', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    const other = await t.signIn()
    const wrong = wrongCode(await started.codeNow())
    for (let i = 0; i < 5; i++) {
      await t.callAs(other.jar, '/api/account/confirm', { body: { code: wrong } })
    }
    const locked = await t.call('/api/account/confirm', { body: { code: await started.codeNow() } })
    expect(locked.status).toBe(429)

    const out = await t.call('/api/account/sessions?scope=others', { method: 'DELETE' })
    expect(out.status).toBe(200)
    expect((await t.callAs(other.jar, '/api/account/page/profile', {})).status).toBe(401)
  })
})

describe('the first way to confirm', () => {
  it.each([
    ['POST', '/api/auth/two-factor/enable'],
    ['GET', '/api/auth/passkey/generate-register-options'],
  ])('needs a recent sign-in: %s %s', async (method, path) => {
    const t = await setUp()
    await t.ageSessions()
    const res = await t.call(path, method === 'POST' ? { body: {} } : {})
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({
      message: 'Sign in again to set this up',
      code: 'SIGN_IN_AGAIN',
    })
    expect((await t.account()).secondStep).toEqual({ authenticator: false, passkeys: [] })
  })

  it('is not asked of someone who has just signed in', async () => {
    const t = await setUp()
    expect((await t.call('/api/auth/two-factor/enable', { body: {} })).status).toBe(200)
  })
})

describe('guesses sent together', () => {
  it('are each counted before any is checked', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    const wrong = wrongCode(await started.codeNow())
    const answers = await Promise.all(
      Array.from({ length: 8 }, () => t.call('/api/account/confirm', { body: { code: wrong } })),
    )
    const statuses = answers.map((res) => res.status)
    expect(statuses.filter((status) => status === 400)).toHaveLength(4)
    expect(statuses.filter((status) => status === 429)).toHaveLength(4)
  })
})

describe('recovery codes', () => {
  it('confirm when typed without the dash, and it is not counted as wrong', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    const code = started.backupCodes[0]!.replace('-', '')

    expect((await t.call('/api/account/confirm', { body: { code } })).status).toBe(200)
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)
  })

  it('confirm once each', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.forgetConfirmation()
    const code = started.backupCodes[0]!

    expect((await t.call('/api/account/confirm', { body: { code } })).status).toBe(200)
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(200)

    await t.forgetConfirmation()
    const reused = await t.call('/api/account/confirm', { body: { code } })
    expect(reused.status).toBe(400)
    expect((await t.call('/api/account/export', { method: 'POST' })).status).toBe(403)
  })

  it('are no way in before the app is on', async () => {
    const t = await setUp()
    const started = await t.startAuthenticator()
    const res = await t.call('/api/account/confirm', { body: { code: started.backupCodes[0] } })
    expect(res.status).toBe(400)
    expect((await t.account()).secondStep.authenticator).toBe(false)
  })

  // Shown once, at setup: whoever has lost the app can't confirm for new ones.
  it('cannot be made again', async () => {
    const t = await setUp()
    const started = await t.turnOnAuthenticator()
    await t.confirmWithApp(started)
    const res = await t.call('/api/auth/two-factor/generate-backup-codes', { body: {} })
    expect(res.status).toBe(403)
    expect((await res.json()).code).not.toBe(CONFIRM_REQUIRED)
    await t.forgetConfirmation()
    const old = await t.call('/api/account/confirm', { body: { code: started.backupCodes[0] } })
    expect(old.status).toBe(200)
  })
})
