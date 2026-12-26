import { describe, expect, it, vi } from 'vitest'
import { CONFIRM_REQUIRED } from '@awaitstep/ir'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// Which of this API's own routes ask a person with a second step to confirm
// first. Ama owns Acme; her session here has an authenticator and has not
// confirmed.

const ORG = 'org=acme'

async function unconfirmed() {
  const h = createSqliteApp()
  await seedAcme(h)
  const state = vi.spyOn(h.adapter, 'getConfirmState').mockResolvedValue({
    confirmedAt: null,
    authenticator: true,
    passkey: false,
    lockedUntil: null,
  })
  // The org's connection `c-1` exists: a missing one is a 404 before anyone is asked.
  vi.spyOn(h.adapter, 'getConnectionPlace').mockResolvedValue({
    id: 'c-1',
    provider: 'cloudflare',
    name: 'Acme production',
    projectId: null,
    updatedAt: '2026-10-20T00:00:00.000Z',
  })
  return { h, state }
}

const SENSITIVE: [string, string, unknown?][] = [
  ['POST', '/api/account/export'],
  ['POST', `/api/api-keys?${ORG}`, { name: 'CI', level: 'organization', permissions: {} }],
  ['PATCH', `/api/api-keys/key-1?${ORG}`, { expiresAt: null }],
  ['POST', `/api/api-keys/key-1/regenerate?${ORG}`, { seen: 'ask_abcd…a71d' }],
  ['DELETE', `/api/api-keys/key-1?${ORG}`],
  ['DELETE', `/api/api-keys/key-1/scope?${ORG}`],
  ['PUT', `/api/members/u-fay/access?${ORG}`, { orgRole: 'admin' }],
  ['DELETE', `/api/members/u-fay?${ORG}`],
  ['PATCH', '/api/workspaces/ws-sales/members/u-eve', { role: 'editor' }],
  ['DELETE', '/api/workspaces/ws-sales/members/u-eve'],
  // Letting someone in.
  ['POST', `/api/invitations?${ORG}`, { email: 'new@example.test', orgRole: 'member' }],
  ['POST', '/api/projects/p-101/invitations', { email: 'new@example.test', role: 'viewer' }],
  ['POST', '/api/projects/p-101/members', { userId: 'u-fay', role: 'viewer' }],
  ['POST', '/api/workspaces/ws-sales/invitations', { email: 'new@example.test', role: 'viewer' }],
  ['POST', '/api/workspaces/ws-sales/members', { userId: 'u-fay', role: 'viewer' }],
  // Credentials the workflows run with.
  ['POST', `/api/connections?${ORG}`, { provider: 'cloudflare', name: 'CF' }],
  ['PATCH', `/api/connections/c-1?${ORG}`, { name: 'CF' }],
  ['DELETE', `/api/connections/c-1?${ORG}`],
  ['POST', '/api/projects/p-101/connections', { connectionId: 'c-1' }],
  ['POST', '/api/projects/p-101/connections/new', { provider: 'cloudflare', name: 'CF' }],
  ['PATCH', '/api/projects/p-101/connections/c-1', { name: 'CF' }],
  ['DELETE', '/api/projects/p-101/connections/c-1'],
  [
    'POST',
    `/api/notification-channels?${ORG}`,
    { kind: 'slack', name: 'Ops', fields: { url: 'https://hooks.slack.com/services/T/B/x' } },
  ],
  ['PATCH', `/api/notification-channels/chn-1?${ORG}`, { enabled: false }],
  ['POST', `/api/notification-channels/chn-1/test?${ORG}`, { fields: { chatId: '1' } }],
  ['PUT', `/api/notification-rules/run.failed?${ORG}`, { version: null, steps: [] }],
  ['DELETE', `/api/notification-channels/chn-1?${ORG}`],
  ['POST', `/api/notification-channels/chn-1/secret?${ORG}`],
  ['POST', `/api/env-vars?${ORG}`, { name: 'TOKEN', value: 'x' }],
  ['PATCH', `/api/env-vars/v-1?${ORG}`, { value: 'y' }],
  ['DELETE', `/api/env-vars/v-1?${ORG}`],
  // Deleting a project or a workspace.
  ['DELETE', '/api/projects/p-101'],
  ['DELETE', '/api/workspaces/ws-sales'],
  // Signing other sessions out.
  ['DELETE', '/api/account/sessions?scope=others'],
  ['DELETE', '/api/account/sessions/s-other'],
]

const send = (h: SqliteApp, who: string, method: string, path: string, body?: unknown) =>
  h.app.request(
    path,
    h.as(who, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }),
  )

describe('routes that ask to confirm first', () => {
  it.each(SENSITIVE)('%s %s', async (method, path, body) => {
    const { h } = await unconfirmed()
    const res = await send(h, 'u-ama', method, path, body)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      error: 'Confirm it’s you first',
      code: CONFIRM_REQUIRED,
      ways: { authenticator: true, passkey: false },
    })
  })

  it('refuses someone who may not make the change before asking them anything', async () => {
    const { h, state } = await unconfirmed()
    const res = await send(h, 'u-fay', 'DELETE', `/api/members/u-dan?${ORG}`)
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBeUndefined()
    expect(state).not.toHaveBeenCalled()
  })

  // Someone else holding a session can lock the codes with wrong guesses; the
  // owner signs in again and must still be able to throw that session out.
  it.each([
    ['DELETE', '/api/account/sessions?scope=others'],
    ['DELETE', '/api/account/sessions/s-other'],
  ])('a session that has just signed in is not asked for %s %s', async (method, path) => {
    const { h, state } = await unconfirmed()
    const init = h.as('u-ama', { method })
    const headers = new Headers(init.headers)
    headers.set('x-test-signed-in', 'now')
    const res = await h.app.request(path, { ...init, headers })
    expect((await res.clone().json()).code).not.toBe(CONFIRM_REQUIRED)
    expect(state).not.toHaveBeenCalled()
  })

  it('asks for the data export two minutes after a confirmation, when other changes pass', async () => {
    const { h, state } = await unconfirmed()
    state.mockResolvedValue({
      confirmedAt: new Date(Date.now() - 120_000).toISOString(),
      authenticator: true,
      passkey: false,
      lockedUntil: null,
    })
    const exported = await send(h, 'u-ama', 'POST', '/api/account/export')
    expect((await exported.json()).code).toBe(CONFIRM_REQUIRED)
    const other = await send(h, 'u-ama', 'DELETE', `/api/members/u-fay?${ORG}`)
    expect((await other.clone().json()).code).not.toBe(CONFIRM_REQUIRED)
  })

  it('a session that has just signed in is still asked for everything else', async () => {
    const { h } = await unconfirmed()
    const init = h.as('u-ama', { method: 'DELETE' })
    const headers = new Headers(init.headers)
    headers.set('x-test-signed-in', 'now')
    const res = await h.app.request('/api/workspaces/ws-sales', { ...init, headers })
    expect((await res.json()).code).toBe(CONFIRM_REQUIRED)
  })

  it.each([
    ['GET', '/api/account/page/profile'],
    ['GET', '/api/account/sessions'],
    ['POST', '/api/account/onboarding/complete'],
    ['GET', `/api/members?${ORG}`],
    ['GET', `/api/api-keys?${ORG}`],
  ])('never ask for %s %s', async (method, path) => {
    const { h, state } = await unconfirmed()
    vi.spyOn(h.adapter, 'getAccountProfile').mockResolvedValue(null)
    vi.spyOn(h.adapter, 'listAccountSessions').mockResolvedValue([])
    vi.spyOn(h.adapter, 'completeOnboarding').mockResolvedValue('2026-11-29T00:00:00.000Z')
    const res = await send(h, 'u-ama', method, path)
    expect((await res.clone().json()).code).not.toBe(CONFIRM_REQUIRED)
    expect(state).not.toHaveBeenCalled()
  })
})
