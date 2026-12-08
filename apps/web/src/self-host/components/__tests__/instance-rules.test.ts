import { describe, expect, it, vi } from 'vitest'
import type { InstancePublicRules } from '@awaitstep/ir/self-host'
import { instanceData, instanceSession, readInstanceSession } from '../../rules'

const rules: InstancePublicRules = {
  signups: 'open',
  orgCreation: 'anyone',
  requireSecondStep: false,
  setupDone: true,
  auditLog: true,
  noOwnerYet: false,
}

describe('instanceSession', () => {
  it.each([
    ['anyone', false, true],
    ['owners', false, false],
    ['owners', true, true],
  ] as const)('orgCreation %s, owner %s: may create an org is %s', (orgCreation, owner, may) => {
    expect(instanceSession({ ...rules, orgCreation }, owner, false).mayCreateOrg).toBe(may)
  })

  it('asks for setup only from an owner, and only until it is done', () => {
    expect(instanceSession({ ...rules, setupDone: false }, true, false).setupNeeded).toBe(true)
    expect(instanceSession({ ...rules, setupDone: false }, false, false).setupNeeded).toBe(false)
    expect(instanceSession(rules, true, false).setupNeeded).toBe(false)
  })
})

function api(answers: Record<string, unknown>) {
  return vi.fn(async (path: string) =>
    path in answers
      ? new Response(JSON.stringify(answers[path]), { status: 200 })
      : new Response('{}', { status: 500 }),
  )
}

const headers = { cookie: 'c=1' }

describe('readInstanceSession', () => {
  it('says nothing, and asks nothing, without the rules', async () => {
    const fetch = api({})
    expect(await readInstanceSession({ fetch, headers, info: undefined, user: {} })).toEqual({})
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reads ownership with the cookie, and the second step only where the rule asks', async () => {
    const fetch = api({
      '/api/ext/instance/me': { owner: true },
      '/api/account/second-step-setup': { required: true },
    })
    const session = await readInstanceSession({
      fetch,
      headers,
      info: { ...rules, requireSecondStep: true },
      user: { twoFactorEnabled: false },
    })
    expect(session).toMatchObject({ secondStepRequired: true, mayCreateOrg: true })
    expect(instanceData(session)?.owner).toBe(true)
    expect(fetch).toHaveBeenCalledWith('/api/ext/instance/me', { headers })

    fetch.mockClear()
    await readInstanceSession({ fetch, headers, info: rules, user: {} })
    expect(fetch).not.toHaveBeenCalledWith('/api/account/second-step-setup', expect.anything())
  })

  it('treats a failed read as not an owner', async () => {
    const session = await readInstanceSession({
      fetch: api({}),
      headers,
      info: { ...rules, orgCreation: 'owners' },
      user: {},
    })
    expect(session.mayCreateOrg).toBe(false)
    expect(instanceData(session)?.owner).toBe(false)
  })
})
