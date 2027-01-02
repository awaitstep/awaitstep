import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  authorizationUrl,
  discover,
  readCallback,
  exchangeCode,
  needsRefresh,
  newChallenge,
  refreshTokens,
  type Fetch,
  type Tokens,
} from '../sign-in.js'

const endpoints = {
  issuer: 'https://flows.example.com',
  authorization_endpoint: 'https://flows.example.com/api/auth/oauth2/authorize',
  token_endpoint: 'https://flows.example.com/api/auth/oauth2/token',
}
const instance = 'https://flows.example.com'

function answering(status: number, body: unknown) {
  const calls: { url: string; body: URLSearchParams }[] = []
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, body: new URLSearchParams(String(init?.body)) })
    return new Response(JSON.stringify(body), { status })
  }
  return { fetch, calls }
}

describe('sign-in', () => {
  it('sends a challenge that is the hash of the verifier it keeps', () => {
    const { verifier, challenge } = newChallenge()
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
    const url = new URL(
      authorizationUrl(endpoints, {
        instance,
        clientId: 'c1',
        redirectUri: 'http://127.0.0.1:5000/callback',
        challenge,
        state: 's1',
      }),
    )
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: 'https://flows.example.com/api/mcp',
      state: 's1',
      // The named list, ahead of the deploy, run and Library commands; never full access.
      access:
        'workspaces:read,workflows:read,workflows:write,workflows:delete,workflows:deploy,workflows:run,library:read,library:write,library:delete',
    })
    expect(url.search).not.toContain(verifier)
  })

  it.each([
    ['/callback?code=abc&state=other&iss=https%3A%2F%2Fflows.example.com', { kind: 'ignore' }],
    ['/callback?code=abc', { kind: 'ignore' }],
    [
      '/callback?error=access_denied&state=s1',
      { kind: 'failed', message: 'Sign-in was not completed: access_denied' },
    ],
    // A code another instance sent the browser here with.
    [
      '/callback?code=abc&state=s1&iss=https%3A%2F%2Fevil.example',
      { kind: 'failed', message: 'Sign-in was not completed: the answer came from elsewhere' },
    ],
    [
      '/callback?code=abc&state=s1',
      { kind: 'failed', message: 'Sign-in was not completed: the answer came from elsewhere' },
    ],
    [
      '/callback?code=abc&state=s1&iss=https%3A%2F%2Fflows.example.com',
      { kind: 'code', code: 'abc' },
    ],
  ])('reads %s', (callback, read) => {
    expect(readCallback(callback, 's1', 'https://flows.example.com')).toEqual(read)
  })

  it('gives the instance’s own reason when it has app sign-in switched off', async () => {
    const off = async () =>
      new Response(JSON.stringify({ error: 'This instance doesn’t let agent apps sign in.' }), {
        status: 404,
      })
    await expect(discover(off, 'https://flows.example.com')).rejects.toThrow(
      'This instance doesn’t let agent apps sign in.',
    )
    const missing = async () => new Response('Not Found', { status: 404 })
    await expect(discover(missing, 'https://flows.example.com')).rejects.toThrow(
      /Couldn’t find app sign-in/,
    )
  })

  it.each(['issuer', 'authorization_endpoint', 'token_endpoint', 'registration_endpoint'])(
    'does not sign in where the %s is on another address',
    async (name) => {
      const document = {
        issuer: 'https://flows.example.com',
        authorization_endpoint: 'https://flows.example.com/authorize',
        token_endpoint: 'https://flows.example.com/token',
        registration_endpoint: 'https://flows.example.com/register',
        [name]: 'https://evil.example/x',
      }
      const fetch = async () => new Response(JSON.stringify(document))
      await expect(discover(fetch, 'https://flows.example.com')).rejects.toThrow(/Not followed/)
    },
  )

  it('trades the code with its verifier for tokens and when they run out', async () => {
    const { fetch, calls } = answering(200, {
      access_token: 'a1',
      refresh_token: 'r1',
      expires_in: 3600,
    })
    const tokens = await exchangeCode(
      fetch,
      endpoints,
      {
        instance,
        clientId: 'c1',
        redirectUri: 'http://127.0.0.1:5000/callback',
        code: 'abc',
        verifier: 'v1',
      },
      1_000,
    )
    // The address is kept, so a later sign-in is the same app to the instance.
    expect(tokens).toEqual({
      clientId: 'c1',
      redirectUri: 'http://127.0.0.1:5000/callback',
      accessToken: 'a1',
      refreshToken: 'r1',
      expiresAt: 3_601_000,
    })
    expect(calls[0]?.body.get('code_verifier')).toBe('v1')
  })

  const held: Tokens = { clientId: 'c1', accessToken: 'a1', refreshToken: 'r1', expiresAt: 100_000 }

  it('renews a minute before the token runs out, not earlier', () => {
    expect(needsRefresh(held, 39_999)).toBe(false)
    expect(needsRefresh(held, 40_000)).toBe(true)
  })

  it('keeps the refresh token when the instance sends no new one', async () => {
    const { fetch } = answering(200, { access_token: 'a2', expires_in: 60 })
    expect(await refreshTokens(fetch, endpoints, instance, held, 0)).toEqual({
      clientId: 'c1',
      accessToken: 'a2',
      refreshToken: 'r1',
      expiresAt: 60_000,
    })
  })

  it('says to sign in again when the access was removed', async () => {
    const { fetch } = answering(400, { error: 'invalid_grant' })
    await expect(refreshTokens(fetch, endpoints, instance, held)).rejects.toThrow(/awaitstep login/)
  })
})
