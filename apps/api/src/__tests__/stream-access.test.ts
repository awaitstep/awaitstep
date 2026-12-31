import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { presetPermissions } from '@awaitstep/ir'
import type { Auth } from '../auth/config.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import { createAuthMiddleware, type AcceptedAuth } from '../middleware/auth.js'
import { requireWorkflowAccess } from '../middleware/ownership.js'
import { requireProject } from '../middleware/project.js'
import { runStreamAccess } from '../middleware/stream-access.js'
import type { AppEnv } from '../types.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

const KEY = 'ask_stream-access-key'
const PATH = `/api/workflows/wf-1/runs/run-1/stream?projectId=${TEST_PROJECT_ID}`

const person = { user: { id: TEST_USER_ID }, session: { id: 's' } }
let session: unknown
let secondStepMissing: boolean
/** What the instance switched off since startup: read again by every check. */
let switchedOff: string[]
const getSession = vi.fn(async (_input: unknown) => session)
const auth = { api: { getSession } } as unknown as Auth

beforeEach(async () => {
  resetStore()
  createTestApp()
  vi.restoreAllMocks()
  getSession.mockReset().mockImplementation(async () => session)
  session = person
  secondStepMissing = false
  switchedOff = []
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Flow',
  })
  await mockDb.createApiKey({
    id: 'key-1',
    level: 'project',
    organizationId: TEST_ORG_ID,
    projectIds: [TEST_PROJECT_ID],
    createdBy: TEST_USER_ID,
    name: 'key',
    keyHash: await hashApiKey(KEY),
    keyPrefix: KEY.slice(0, 8),
    scopes: '["read"]',
    permissions: JSON.stringify(presetPermissions('project', 'full')),
    expiresAt: null,
  })
})

/** Opens the route, lets `change` happen while it is open, and says whether it would still be let in. */
async function afterOpening(
  change: () => void,
  headers: Record<string, string> = {},
  accepts?: AcceptedAuth,
  agentToolCall = false,
) {
  const app = new Hono<AppEnv>()
  app.use('*', async (c, next) => {
    c.set('db', mockDb)
    c.set('policy', {
      access: { secondStepMissing: async () => secondStepMissing },
      disabledFeatures: async () => switchedOff,
    } as unknown as AppEnv['Variables']['policy'])
    c.set('agentToolCall', agentToolCall)
    c.set('startupDisabledFeatures', new Set())
    c.set('disabledFeatures', new Set())
    // An agent app's token: the grant `key-1` acts as, for one app.
    c.set('oauthTokens', async (request) =>
      request.headers.get('authorization') === `Bearer ${AGENT_TOKEN}`
        ? { grantId: 'key-1', clientId: AGENT_APP }
        : null,
    )
    await next()
  })
  app.use('*', createAuthMiddleware(auth))
  app.use('*', requireProject)
  const path = '/api/workflows/:workflowId/runs/:runId/stream'
  app.use(path, requireWorkflowAccess)
  app.get(path, runStreamAccess(auth, accepts), async (c) => {
    change()
    const allowed = await c
      .get('stillAllowed')()
      .catch(() => 'unknown')
    return c.json({ allowed })
  })
  const res = await app.request(PATH, { headers })
  expect(res.status).toBe(200)
  return ((await res.json()) as { allowed: boolean | 'unknown' }).allowed
}

const asKey = { Authorization: `Bearer ${KEY}` }
const AGENT_TOKEN = 'agent-access-token'
const AGENT_APP = 'https://agent.example/client.json'
const asAgent = { Authorization: `Bearer ${AGENT_TOKEN}` }

/** The grant an agent app's token acts as, changed: what its next read answers. */
function grantBecomes(over: Record<string, unknown> | null) {
  return async () => {
    const row = await mockDb.getApiKeyAuthByHash(await hashApiKey(KEY))
    vi.spyOn(mockDb, 'getApiKeyAuthByOAuthGrant').mockResolvedValue(
      over && ({ ...row!, source: 'oauth', ...over } as never),
    )
  }
}

/** The stored key, changed: what its next read answers. */
async function keyBecomes(over: Record<string, unknown> | null) {
  const row = await mockDb.getApiKeyAuthByHash(await hashApiKey(KEY))
  return () =>
    void vi
      .spyOn(mockDb, 'getApiKeyAuthByHash')
      .mockResolvedValue(over && ({ ...row!, ...over } as never))
}

describe('whether an open run stream may go on', () => {
  it.each([
    ['a session', {}],
    ['a key', asKey],
  ])('is yes for %s nothing changed for, leaving no sign of use', async (_name, headers) => {
    const used = vi.spyOn(mockDb, 'updateApiKeyLastUsed')
    expect(await afterOpening(() => used.mockClear(), headers)).toBe(true)
    expect(used).not.toHaveBeenCalled()
  })

  it('asks for the session without extending it', async () => {
    await afterOpening(() => {})
    expect(getSession.mock.calls.map(([input]) => (input as { query?: unknown }).query)).toEqual([
      undefined,
      { disableRefresh: true },
    ])
  })

  it.each<[string, () => void]>([
    ['signed out', () => void (session = null)],
    [
      'signed in as someone else',
      () => void (session = { ...person, user: { id: 'someone-else' } }),
    ],
    ['without the second step it now needs', () => void (secondStepMissing = true)],
    [
      'out of the project',
      () => void vi.spyOn(mockDb, 'getProjectIfMember').mockResolvedValue(null),
    ],
    [
      'out of the workspace',
      () => void vi.spyOn(mockDb, 'getWorkflowForUser').mockResolvedValue(null),
    ],
  ])('is no for a person %s', async (_name, change) => {
    expect(await afterOpening(change)).toBe(false)
  })

  it.each([
    ['another project', 'workflow', { projectId: 'elsewhere' }],
    ['another organization, its project with it', 'project', { organizationId: 'org-2' }],
  ] as const)('is no once the workflow is in %s', async (_name, part, over) => {
    const change = () => {
      if (part === 'workflow') {
        const read = mockDb.getWorkflowForUser.bind(mockDb)
        vi.spyOn(mockDb, 'getWorkflowForUser').mockImplementation(async (...args) => {
          const found = (await read(...args))!
          return { ...found, workflow: { ...found.workflow, ...over } }
        })
      } else {
        const read = mockDb.getProjectIfMember.bind(mockDb)
        vi.spyOn(mockDb, 'getProjectIfMember').mockImplementation(async (...args) => {
          const found = (await read(...args))!
          return { ...found, project: { ...found.project, ...over } }
        })
      }
    }
    expect(await afterOpening(change)).toBe(false)
  })

  it.each([
    ['revoked', null],
    ['expired', { expiresAt: '2020-01-01T00:00:00Z' }],
    ['no longer allowed to read runs', { permissions: JSON.stringify({ workflows: ['read'] }) }],
    ['no longer for this project', { projectScopes: ['elsewhere'] }],
    ['made by someone who has left', { createdByIsMember: false }],
    ['made by a key that was revoked', { parentKeyLive: false }],
  ])('is no for a key %s', async (_name, over) => {
    expect(await afterOpening(await keyBecomes(over), asKey)).toBe(false)
  })

  it('is yes for an agent app whose grant still holds, and no once agents are switched off', async () => {
    const live = await grantBecomes({})
    await live()
    expect(await afterOpening(() => {}, asAgent)).toBe(true)
    expect(await afterOpening(() => void (switchedOff = ['agents']), asAgent)).toBe(false)
  })

  it('is no for an agent app whose grant was revoked', async () => {
    await (
      await grantBecomes({})
    )()
    const revoke = () => void vi.spyOn(mockDb, 'getApiKeyAuthByOAuthGrant').mockResolvedValue(null)
    expect(await afterOpening(revoke, asAgent)).toBe(false)
  })

  it('is asked of the kinds of caller the entry lets in', async () => {
    expect(await afterOpening(() => {}, asKey, 'sessions')).toBe(false)
    expect(await afterOpening(() => {}, {}, 'sessions')).toBe(true)
  })

  it('is yes on a sessions-only entry for an agent app’s tool, and no for its token sent from outside', async () => {
    await (
      await grantBecomes({})
    )()
    expect(await afterOpening(() => {}, asAgent, 'sessions', true)).toBe(true)
    expect(await afterOpening(() => {}, asAgent, 'sessions')).toBe(false)
  })

  it('is not a no when the check fails, but unknown, and the log does not quote why', async () => {
    const lines = (['error', 'warn', 'log'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    )
    const change = () =>
      void vi.spyOn(mockDb, 'getProjectIfMember').mockRejectedValue(new Error('sk-planted-secret'))
    expect(await afterOpening(change)).toBe('unknown')
    const logged = JSON.stringify(lines.map((line) => line.mock.calls))
    expect(logged).toContain('access check failed')
    expect(logged).not.toContain('sk-planted-secret')
  })
})
