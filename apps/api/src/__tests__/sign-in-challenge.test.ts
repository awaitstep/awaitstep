import { SIGN_IN_CHALLENGE_FAILED, SIGN_IN_CHALLENGE_HEADER } from '@awaitstep/ir'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { describe, expect, it, vi } from 'vitest'
import { createAuth } from '../auth/config.js'
import { appPolicyOf } from '../lib/access-policy.js'
import { CLIENT_IP_HEADER } from '../lib/client-ip.js'
import { MAX_CHALLENGE_TOKEN, type SignInChallenge } from '../lib/sign-in-challenge.js'
import { createSqliteApp } from './sqlite-app.js'

const BASE = 'http://localhost:8080'

type Verify = SignInChallenge['verify']

function authWith(verify: Verify | undefined) {
  const h = createSqliteApp()
  const mailed: string[] = []
  const auth = createAuth({
    baseURL: BASE,
    secret: 'x'.repeat(40),
    database: drizzleAdapter(h.db, { provider: 'sqlite', schema: h.schema }),
    rateLimit: false,
    sendMagicLink: async ({ email }) => {
      mailed.push(email)
    },
    github: { clientId: 'id', clientSecret: 'secret' },
    ...(verify && { signInChallenge: { verify } }),
  })
  return { auth, mailed }
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${BASE}/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

const LINK = ['/sign-in/magic-link', { email: 'ada@example.test' }] as const
const SOCIAL = ['/sign-in/social', { provider: 'github', callbackURL: '/' }] as const

describe('the sign-in challenge', () => {
  it.each([
    ['an email link', LINK, 'email-link'],
    ['a provider sign-in', SOCIAL, 'social'],
  ] as const)('hands %s’s answer and client address to the check', async (_label, call, method) => {
    const verify = vi.fn<Verify>(async () => true)
    const { auth } = authWith(verify)
    const res = await auth.handler(
      post(call[0], call[1], {
        [SIGN_IN_CHALLENGE_HEADER]: 'tok-1',
        [CLIENT_IP_HEADER]: '1.2.3.4',
      }),
    )
    expect(res.status).toBe(200)
    expect(verify).toHaveBeenCalledExactlyOnceWith({ token: 'tok-1', ip: '1.2.3.4', method })
  })

  it.each([
    ['says no', async () => false],
    [
      'throws',
      async () => {
        throw new Error('unreachable')
      },
    ],
  ] as [string, Verify][])(
    'refuses the sign-in and mails nothing when the check %s',
    async (_l, verify) => {
      const { auth, mailed } = authWith(verify)
      for (const [path, body] of [LINK, SOCIAL]) {
        const res = await auth.handler(post(path, body, { [SIGN_IN_CHALLENGE_HEADER]: 'tok' }))
        expect(res.status).toBe(403)
        expect((await res.json()).code).toBe(SIGN_IN_CHALLENGE_FAILED)
      }
      expect(mailed).toEqual([])
    },
  )

  it.each([
    ['no answer', {}],
    [
      'an answer too long to be one',
      { [SIGN_IN_CHALLENGE_HEADER]: 'a'.repeat(MAX_CHALLENGE_TOKEN + 1) },
    ],
  ])('hands the check null for %s', async (_label, headers) => {
    const verify = vi.fn<Verify>(async ({ token }) => token !== null)
    const { auth } = authWith(verify)
    const res = await auth.handler(post(LINK[0], LINK[1], headers))
    expect(res.status).toBe(403)
    expect(verify.mock.calls[0]![0].token).toBeNull()
  })

  it.each([
    ['its options', new Request(`${BASE}/api/auth/passkey/generate-authenticate-options`)],
    ['the sign-in itself', post('/passkey/verify-authentication', { response: {} })],
  ])('asks nothing of a passkey sign-in: %s', async (_label, request) => {
    const verify = vi.fn<Verify>(async () => false)
    const { auth } = authWith(verify)
    const res = await auth.handler(request)
    expect(res.status).not.toBe(403)
    expect(verify).not.toHaveBeenCalled()
  })

  it('asks nothing of a call from this server', async () => {
    const verify = vi.fn<Verify>(async () => false)
    const { auth, mailed } = authWith(verify)
    await auth.api.signInMagicLink({ body: { email: 'ada@example.test' }, headers: new Headers() })
    expect(verify).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(mailed).toEqual(['ada@example.test']))
  })

  it('leaves sign-in as it was where no extension sets one', async () => {
    const { auth, mailed } = authWith(undefined)
    const res = await auth.handler(post(LINK[0], LINK[1]))
    expect(res.status).toBe(200)
    await vi.waitFor(() => expect(mailed).toEqual(['ada@example.test']))
  })
})

describe('the app policy’s sign-in challenge', () => {
  const challenge: SignInChallenge = { verify: async () => true }

  it('is the one extension’s, or none', () => {
    expect(appPolicyOf([{ id: 'plain' }]).signInChallenge).toBeUndefined()
    expect(
      appPolicyOf([{ id: 'plain' }, { id: 'asks', signInChallenge: challenge }]).signInChallenge,
    ).toBe(challenge)
  })

  it('refuses to start where two extensions set one', () => {
    expect(() =>
      appPolicyOf([
        { id: 'a', signInChallenge: challenge },
        { id: 'b', signInChallenge: challenge },
      ]),
    ).toThrow(/a, b/)
  })
})
