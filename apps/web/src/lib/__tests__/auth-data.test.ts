import { describe, expect, it, vi } from 'vitest'
import type { WebExtension } from '../../extensions/types'
import { loadAuthData, welcomeNeeds } from '../auth-data'

const SESSION = { session: { id: 's1' }, user: { id: 'u1' } }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function api(routes: Record<string, () => Promise<Response>>) {
  return vi.fn((path: string) => routes[path]?.() ?? Promise.resolve(json({}, 404)))
}

describe('loadAuthData', () => {
  it('returns the session, organizations and what the instance turns on and off', async () => {
    const fetch = api({
      '/api/auth/get-session': async () => json(SESSION),
      '/api/instance': async () => json({ features: ['test-ext'], disabled: ['playground'] }),
      '/api/auth/organization/list': async () => json([{ id: 'o1' }]),
    })
    expect(await loadAuthData(fetch, 'c=1')).toEqual({
      sessionData: SESSION,
      organizations: [{ id: 'o1' }],
      features: ['test-ext'],
      disabled: ['playground'],
      ext: {},
      sessions: {},
    })
    expect(fetch).toHaveBeenCalledWith('/api/auth/get-session', { headers: { cookie: 'c=1' } })
  })

  it('asks for the instance beside the session, not after it', async () => {
    let answerSession!: (res: Response) => void
    const fetch = api({
      '/api/auth/get-session': () => new Promise((resolve) => (answerSession = resolve)),
      '/api/instance': async () => json({ features: [] }),
      '/api/auth/organization/list': async () => json([]),
    })
    const loading = loadAuthData(fetch, 'c=1')
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/auth/get-session',
      '/api/instance',
    ])
    answerSession(json(SESSION))
    await loading
  })

  it('loads with no features and nothing switched off when the instance answer fails', async () => {
    const fetch = api({
      '/api/auth/get-session': async () => json(SESSION),
      '/api/instance': async () => json({ error: 'boom' }, 500),
      '/api/auth/organization/list': async () => json([]),
    })
    const data = await loadAuthData(fetch, 'c=1')
    expect(data?.features).toEqual([])
    expect(data?.disabled).toEqual([])
  })

  it("hands each enabled extension's session hook the cookie and its own facts", async () => {
    const session = vi.fn(async () => ({ mayCreateOrg: false, setupNeeded: true }))
    const extensions: WebExtension[] = [
      { id: 'on', session, slots: { 'welcome.setup': () => null } },
      { id: 'off', session: vi.fn(async () => ({ secondStepRequired: true })) },
      {
        id: 'broken',
        session: async () => {
          throw new Error('boom')
        },
      },
    ]
    const fetch = api({
      '/api/auth/get-session': async () => json(SESSION),
      '/api/instance': async () =>
        json({ features: ['on', 'broken'], disabled: [], ext: { on: { a: 1 } } }),
      '/api/auth/organization/list': async () => json([]),
    })
    const data = await loadAuthData(fetch, 'c=1', extensions)
    expect(data?.sessions).toEqual({ on: { mayCreateOrg: false, setupNeeded: true } })
    expect(session).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { cookie: 'c=1' }, info: { a: 1 }, user: SESSION.user }),
    )
    expect(extensions[1]!.session).not.toHaveBeenCalled()
    expect(welcomeNeeds(data!, extensions)).toEqual({ secondStep: false, setup: true })
  })

  it('is null without a session', async () => {
    const signedOut = api({
      '/api/auth/get-session': async () => json(null),
      '/api/instance': async () => json({ features: [] }),
    })
    expect(await loadAuthData(signedOut, 'c=1')).toBeNull()
    const refused = api({
      '/api/auth/get-session': async () => json({ error: 'x' }, 401),
      '/api/instance': async () => json({ features: [] }),
    })
    expect(await loadAuthData(refused, 'c=1')).toBeNull()
  })
})
