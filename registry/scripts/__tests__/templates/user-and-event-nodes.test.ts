import { beforeEach, describe, expect, it, vi } from 'vitest'
import clerk from '../../../nodes/clerk/1.0.0/template.js'
import posthog from '../../../nodes/posthog/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = (template: unknown, env: Record<string, string>) => (config: Record<string, unknown>) =>
  (template as Template)({ config, env })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Clerk', () => {
  const ask = run(clerk, { CLERK_SECRET_KEY: 'sk_test_clerk_secret' })
  const user = {
    id: 'user_1',
    primary_email_address_id: 'idn_2',
    email_addresses: [
      { id: 'idn_1', email_address: 'old@example.com' },
      { id: 'idn_2', email_address: 'ada@example.com', verification: { token: 'do-not-return' } },
    ],
    first_name: 'Ada',
    last_name: null,
    username: 'ada',
    external_id: 'crm-9',
    banned: false,
    locked: false,
    public_metadata: { plan: 'pro' },
    private_metadata: { stripeSecret: 'do-not-return' },
    created_at: 1700000000000,
  }

  it('creates a user and returns what a workflow reads, leaving private data at Clerk', async () => {
    const fetchMock = mockFetch(user)
    const output = await ask({
      action: 'Create User',
      emailAddress: 'ada@example.com',
      firstName: 'Ada',
      username: 'ada',
      externalId: 'crm-9',
      publicMetadata: '{"plan":"pro"}',
      skipPasswordRequirement: true,
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.clerk.com/v1/users')
    expect(request.headers.Authorization).toBe('Bearer sk_test_clerk_secret')
    expect(request.body).toEqual({
      username: 'ada',
      first_name: 'Ada',
      external_id: 'crm-9',
      email_address: ['ada@example.com'],
      public_metadata: { plan: 'pro' },
      skip_password_requirement: true,
    })
    expect(output).toEqual({
      id: 'user_1',
      email: 'ada@example.com',
      emailAddresses: ['old@example.com', 'ada@example.com'],
      firstName: 'Ada',
      lastName: null,
      username: 'ada',
      externalId: 'crm-9',
      banned: false,
      locked: false,
      publicMetadata: { plan: 'pro' },
      createdAt: 1700000000000,
    })
    expect(JSON.stringify(output)).not.toContain('do-not-return')
  })

  it.each([
    ['Get User', 'GET', 'https://api.clerk.com/v1/users/user_1'],
    ['Ban User', 'POST', 'https://api.clerk.com/v1/users/user_1/ban'],
  ])('%s calls the user by id', async (action, method, url) => {
    const fetchMock = mockFetch(user)
    await ask({ action, userId: 'user_1' })
    const request = sent(fetchMock)
    expect(request.method).toBe(method)
    expect(request.url).toBe(url)
    expect(request.body).toBeUndefined()
  })

  it('changes only what was filled in', async () => {
    const fetchMock = mockFetch(user)
    await ask({ action: 'Update User', userId: 'user_1', lastName: 'Lovelace' })
    const request = sent(fetchMock)
    expect(request.method).toBe('PATCH')
    expect(request.body).toEqual({ last_name: 'Lovelace' })
  })

  it('never sends a password, whatever a workflow puts under that name', async () => {
    const fetchMock = mockFetch(user)
    await ask({
      action: 'Update User',
      userId: 'user_1',
      firstName: 'Ada',
      password: 'hunter2hunter2',
    })
    expect(sent(fetchMock).body).toEqual({ first_name: 'Ada' })
  })

  it.each(['user_1/../../instance', 'user 1', ''])(
    'refuses the user id "%s", which is part of the address',
    async (userId) => {
      const fetchMock = mockFetch(user)
      await expect(ask({ action: 'Ban User', userId })).rejects.toThrow('Clerk: User is')
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )
})

describe('PostHog', () => {
  const ask = run(posthog, { POSTHOG_API_KEY: 'phc_posthog_project_token' })

  it('records an event for a person, with the project token in the body', async () => {
    const fetchMock = mockFetch({ status: 1 })
    const output = await ask({
      action: 'Capture Event',
      region: 'EU',
      distinctId: 'user-1',
      event: 'order_completed',
      properties: '{"amount":49}',
      timestamp: '2026-01-31T09:00:00Z',
    })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://eu.i.posthog.com/i/v0/e/')
    expect(request.body).toEqual({
      api_key: 'phc_posthog_project_token',
      event: 'order_completed',
      distinct_id: 'user-1',
      properties: { amount: 49 },
      timestamp: '2026-01-31T09:00:00Z',
    })
    expect(output).toEqual({ event: 'order_completed', distinctId: 'user-1', data: { status: 1 } })
  })

  it('sets what is known about a person', async () => {
    const fetchMock = mockFetch('')
    const output = await ask({
      action: 'Identify',
      distinctId: 'user-1',
      personProperties: { plan: 'pro' },
    })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://us.i.posthog.com/i/v0/e/')
    expect(request.body).toEqual({
      api_key: 'phc_posthog_project_token',
      event: '$identify',
      distinct_id: 'user-1',
      properties: { $set: { plan: 'pro' } },
    })
    expect(output).toEqual({ event: '$identify', distinctId: 'user-1', data: {} })
  })

  it.each([
    [
      'a person id longer than PostHog takes',
      { distinctId: 'x'.repeat(201), event: 'e' },
      'Person is longer than 200 characters',
    ],
    [
      'a time that is not one',
      { distinctId: 'u', event: 'e', timestamp: 'tomorrow-ish' },
      'Time must be a date and time',
    ],
    [
      'properties that are not an object',
      { distinctId: 'u', event: 'e', properties: '[1]' },
      'Properties must be an object',
    ],
  ])('refuses %s before anything is sent', async (_name, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask({ action: 'Capture Event', ...config })).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
