import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  authorizationUrl,
  codeFromCallback,
  exchangeCode,
  needsRefresh,
  newChallenge,
  refreshTokens,
  type Fetch,
  type Tokens,
} from '../sign-in.js'

const endpoints = {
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
    })
    expect(url.search).not.toContain(verifier)
  })

  it.each([
    ['/callback?code=abc&state=other', /did not match/],
    ['/callback?state=s1', /did not match/],
    ['/callback?error=access_denied&state=s1', /access_denied/],
  ])('takes no code from %s', (callback, message) => {
    expect(() => codeFromCallback(callback, 's1')).toThrow(message)
  })

  it('takes the code when the state is the one it sent', () => {
    expect(codeFromCallback('/callback?code=abc&state=s1', 's1')).toBe('abc')
  })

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
    expect(tokens).toEqual({
      clientId: 'c1',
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
