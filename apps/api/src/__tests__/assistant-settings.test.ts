import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { AssistantSettings, AssistantStatus } from '@awaitstep/ir'
import { ModelError, type ModelRequest } from '../assistant/model/types.js'
import {
  createInstanceApp,
  type InstanceApp,
} from '../self-host/__tests__/fixtures/instance-app.js'
import { seedAcme } from './sqlite-app.js'

// Who connects the Assistant's model, what a save checks, and that no key
// ever comes back. The check's request is answered here, not by a provider.

const KEY = 'made-up-key-one'

let h: InstanceApp
let checks: { request: ModelRequest; fetch: typeof fetch }[]
let refuse: Error | null
const publicFetch = vi.fn<typeof fetch>()
const instanceFetch = vi.fn<typeof fetch>()

const settings = (user: string, path = '', body?: unknown, method = 'PUT') =>
  h.app.request(
    `/api/assistant/settings${path}?org=acme`,
    h.as(user, body === undefined ? {} : h.json(body, method)),
  )
const instance = (user: string, path: string, body?: unknown, method = 'PUT') =>
  h.app.request(
    `/api/ext/instance/assistant${path}`,
    h.as(user, body === undefined ? {} : h.json(body, method)),
  )
const status = async (user: string) =>
  (await (
    await h.app.request('/api/assistant/status?org=acme', h.as(user))
  ).json()) as AssistantStatus

const anthropic = { provider: 'anthropic', key: KEY, opened: null }
const other = { provider: 'other', model: 'made-up', key: KEY, opened: null }

beforeEach(async () => {
  checks = []
  refuse = null
  h = createInstanceApp(
    {},
    {
      tokenCrypto: await (
        await import('../lib/token-crypto.js')
      ).createTokenCrypto('ab'.repeat(32)),
      publicFetch,
      assistant: {
        instanceFetch,
        client: async (request, fetch) => {
          checks.push({ request, fetch })
          if (refuse) throw refuse
          const call = { type: 'call' as const, id: '1', name: 'report_ready', input: {} }
          return { parts: [call], native: null, stop: 'calls' }
        },
      },
    },
  )
  await seedAcme(h)
})

describe('an organization’s model', () => {
  it('is connected after a real request, and its key never comes back', async () => {
    expect((await settings('u-ama', '/model', anthropic)).status).toBe(204)
    expect(checks[0]).toMatchObject({
      fetch: publicFetch,
      request: { target: { key: KEY, model: 'claude-sonnet-5-6' } },
    })
    const text = await (await settings('u-ben')).text()
    expect(JSON.parse(text)).toMatchObject({
      off: false,
      instanceModel: false,
      model: { providerName: 'Anthropic', hasKey: true, keySetByName: 'Ama Mensah' },
    })
    expect(text).not.toContain(KEY)
    const [row] = await h.db.select().from(h.schema.assistantSettings)
    expect(JSON.stringify(row)).not.toContain(KEY)
    const [event] = await h.db
      .select()
      .from(h.schema.auditEvents)
      .where(eq(h.schema.auditEvents.event, 'assistant.model'))
    expect(event).toMatchObject({ actorId: 'u-ama' })
    expect(JSON.stringify(event)).not.toContain(KEY)
  })

  it('is its owners’ and admins’ alone', async () => {
    for (const user of ['u-dan', 'u-eve']) {
      expect((await settings(user)).status).toBe(403)
      expect((await settings(user, '/model', anthropic)).status).toBe(403)
      expect((await settings(user, '/off', { off: true })).status).toBe(403)
    }
    expect(checks).toHaveLength(0)
    expect(await status('u-dan')).toEqual({
      off: false,
      provider: null,
      model: null,
      canManage: false,
      askName: 'Ama Mensah',
    })
  })

  it.each([
    ['the key', new ModelError('key', 'private words'), 'Anthropic refused the key.'],
    ['tools', new ModelError('no-tools', 'private words'), 'doesn’t support tools'],
    ['a private address', refusedAddress(), 'Use a public address.'],
  ])('is not saved when the request is refused for %s', async (_, error, words) => {
    refuse = error
    const res = await settings('u-ama', '/model', anthropic)
    expect(res.status).toBe(422)
    const text = await res.text()
    expect(text).toContain(words)
    expect(text).not.toContain('private words')
    expect(((await (await settings('u-ama')).json()) as AssistantSettings).model).toBeNull()
  })

  it.each(['http://models.example.com/v1', 'ftp://x', 'https://me:pw@models.example.com', 'nope'])(
    'is not asked at %s',
    async (address) => {
      expect((await settings('u-ama', '/model', { ...other, address })).status).toBe(422)
      expect(checks).toHaveLength(0)
    },
  )

  it('keeps its key only for the address it was typed for', async () => {
    await settings('u-ama', '/model', { ...other, address: 'https://models.example.com/v1' })
    const { model } = (await (await settings('u-ama')).json()) as AssistantSettings
    const edit = { ...other, key: undefined, opened: model!.revision }
    // Another address would hand the key to whoever runs it.
    await settings('u-ben', '/model', { ...edit, address: 'https://elsewhere.example.com/v1' })
    expect(checks.at(-1)!.request.target.key).toBeNull()
    await h.adapter.assistantSettings.get('org-acme')
    const { model: now } = (await (await settings('u-ama')).json()) as AssistantSettings
    expect(now!.hasKey).toBe(false)
    expect((await settings('u-ama', '/model', { ...edit, address: model!.address })).status).toBe(
      422,
    )
  })

  it('off, answers nobody and keeps the key', async () => {
    await settings('u-ama', '/model', anthropic)
    expect((await settings('u-ama', '/off', { off: true })).status).toBe(204)
    expect(await status('u-dan')).toMatchObject({ off: true })
    const now = (await (await settings('u-ama')).json()) as AssistantSettings
    expect(now).toMatchObject({ off: true, model: { hasKey: true } })
  })
})

describe('the instance’s model', () => {
  beforeEach(async () => {
    await h.makeOwner('u-ama')
  })

  it('answers for organizations without their own, and may be on a private address', async () => {
    const write = { ...other, address: 'http://10.0.0.5:11434/v1' }
    expect((await instance('u-ben', '/model', write)).status).toBe(403)
    expect((await instance('u-ama', '/model', write)).status).toBe(204)
    expect(checks[0]!.fetch).toBe(instanceFetch)
    expect(await status('u-dan')).toMatchObject({ provider: 'Other (OpenAI-compatible)' })
    expect(await (await settings('u-ben')).json()).toEqual({
      off: false,
      model: null,
      instanceModel: true,
    })
    const text = await (await instance('u-ama', '/model')).text()
    expect(text).toContain('10.0.0.5')
    expect(text).not.toContain(KEY)

    await settings('u-ben', '/model', anthropic)
    expect(await status('u-dan')).toMatchObject({ provider: 'Anthropic', model: null })
    expect(await status('u-ben')).toMatchObject({ model: expect.stringContaining('claude') })
    expect(await (await settings('u-ben')).json()).toMatchObject({ instanceModel: true })
  })

  it('goes away with the switch in Features, for everyone', async () => {
    await instance('u-ama', '/model', anthropic)
    const res = await h.app.request(
      '/api/ext/instance/settings',
      h.as('u-ama', h.json({ disabledFeatures: ['assistant'] }, 'PATCH')),
    )
    expect(res.ok).toBe(true)
    for (const path of ['/status', '/chats', '/settings']) {
      expect((await h.app.request(`/api/assistant${path}?org=acme`, h.as('u-ama'))).status).toBe(
        403,
      )
    }
  })
})

function refusedAddress() {
  const cause = new Error('private address')
  cause.name = 'PrivateAddressError'
  return new ModelError('busy', 'fetch failed', { cause: new TypeError('fetch failed', { cause }) })
}
