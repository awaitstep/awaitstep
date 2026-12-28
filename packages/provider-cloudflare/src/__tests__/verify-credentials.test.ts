import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudflareWorkflowsAdapter } from '../adapter.js'

const ACC = 'a'.repeat(32)
const USER = '/user/tokens/verify'
const ACCOUNT = `/accounts/${ACC}/tokens/verify`

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
const ACTIVE = json(200, { result: { status: 'active' } })
const REFUSED = json(401, { success: false, errors: [{ code: 1000 }] })

/** Answers by path; anything not listed is a 404. Returns the paths asked. */
function stubCloudflare(answers: Record<string, Response | Error>) {
  const fetchMock = vi.fn((url: string) => {
    const answer = answers[String(url).replace(/^.*\/v4/, '')] ?? json(404, {})
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone())
  })
  vi.stubGlobal('fetch', fetchMock)
  return () => fetchMock.mock.calls.map(([url]) => String(url).replace(/^.*\/v4/, ''))
}

const verify = (credentials: Record<string, string> = {}) =>
  new CloudflareWorkflowsAdapter().verifyCredentials({
    provider: 'cloudflare',
    credentials: { accountId: ACC, apiToken: 'tok', ...credentials },
    options: {},
  })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the check a deploy makes of its connection’s token', () => {
  it('passes a user token with one request', async () => {
    const paths = stubCloudflare({ [USER]: ACTIVE })
    await expect(verify()).resolves.toEqual({ valid: true })
    expect(paths()).toEqual([USER])
  })

  it('passes an account-owned token, which only its account verifies', async () => {
    const paths = stubCloudflare({ [USER]: REFUSED, [ACCOUNT]: ACTIVE })
    await expect(verify()).resolves.toEqual({ valid: true })
    expect(paths()).toEqual([USER, ACCOUNT])
  })

  it.each([
    ['a token both endpoints refuse', { [USER]: REFUSED, [ACCOUNT]: REFUSED }, 'This API token is wrong or has expired.'], // prettier-ignore
    ['a token that is no longer active', { [USER]: json(200, { result: { status: 'expired' } }) }, 'This API token is wrong or has expired.'], // prettier-ignore
    ['Cloudflare not answering', { [USER]: new Error('network') }, 'Couldn’t check the API token with Cloudflare.'], // prettier-ignore
    ['Cloudflare failing', { [USER]: json(503, {}) }, 'Couldn’t check the API token with Cloudflare.'], // prettier-ignore
  ])('stops the deploy on %s, saying which it was', async (_name, answers, error) => {
    stubCloudflare(answers as Record<string, Response | Error>)
    await expect(verify()).resolves.toEqual({ valid: false, error })
  })

  it.each([
    ['still reaches its account', json(200, { result: { id: ACC } }), { valid: true }],
    ['was revoked', json(401, {}), { valid: false, error: 'Cloudflare no longer accepts this sign-in. Reconnect the account.' }], // prettier-ignore
  ])('reads an OAuth connection that %s off its account', async (_name, answer, expected) => {
    const paths = stubCloudflare({ [`/accounts/${ACC}`]: answer })
    await expect(verify({ authKind: 'oauth' })).resolves.toEqual(expected)
    expect(paths()).toEqual([`/accounts/${ACC}`])
  })
})
