import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SECOND_STEP_SETUP_REQUIRED } from '@awaitstep/ir'
import { LAST_INSTANCE_OWNER, OWNER_INVITE_TTL_MS } from '@awaitstep/ir/self-host'
import { createInstanceApp, type InstanceApp } from './fixtures/instance-app.js'

// Instance settings on the real database: who may read and change them, and
// what everyone else sees of them. The extension's routes are at /api/ext/instance.

type Options = Parameters<typeof createInstanceApp>[1]
type SqliteApp = InstanceApp

async function install(options: Options = {}) {
  const h = createInstanceApp({}, options)
  await h.seed.person('u-ama', 'Ama Mensah', 'ama@acme.test')
  await h.makeOwner('u-ama')
  await h.seed.person('u-ben', 'Ben Okoro', 'ben@acme.test')
  await h.seed.org('org-acme', 'Acme', 'acme')
  await h.seed.member('u-ama', 'org-acme', 'owner')
  await h.seed.member('u-ben', 'org-acme', 'member')
  return h
}

const patch = (h: SqliteApp, who: string, body: unknown) =>
  h.app.request('/api/ext/instance/settings', h.as(who, h.json(body, 'PATCH')))

const patchPlatform = (h: SqliteApp, who: string, body: unknown) =>
  h.app.request('/api/ext/instance/platform', h.as(who, h.json(body, 'PATCH')))

const LOGGING = {
  logs: true,
  traces: true,
  keepLogs: false,
  keepTraces: false,
  invocationLogs: true,
}

const WRITES: [string, string, unknown][] = [
  ['PATCH', '/api/ext/instance/settings', { signups: 'invited' }],
  ['PATCH', '/api/ext/instance/platform', { cloudflare: { logging: LOGGING } }],
  ['POST', '/api/ext/instance/owners', { email: 'ben@acme.test' }],
  ['DELETE', '/api/ext/instance/owners/u-ama', undefined],
]
const READS: [string, string, unknown][] = [
  ['GET', '/api/ext/instance/settings', undefined],
  ['GET', '/api/ext/instance/features', undefined],
  ['GET', '/api/ext/instance/platform', undefined],
  ['GET', '/api/ext/instance/owners', undefined],
]

async function callAll(h: SqliteApp, init: (i: RequestInit) => RequestInit) {
  const statuses: Record<string, number> = {}
  for (const [method, path, body] of [...READS, ...WRITES]) {
    const res = await h.app.request(
      path,
      init({ method, ...(body !== undefined && { body: JSON.stringify(body) }) }),
    )
    statuses[`${method} ${path}`] = res.status
    expect(await res.json(), `${method} ${path}`).toHaveProperty('error')
  }
  return statuses
}

describe('who reaches instance settings', () => {
  it('refuses someone who is not an owner, and changes nothing', async () => {
    const h = await install()
    const statuses = await callAll(h, (init) => h.as('u-ben', init))
    expect(new Set(Object.values(statuses))).toEqual(new Set([403]))
    expect((await h.store.getRules())?.signups).toBe('open')
    expect(await h.store.isOnlyOwner('u-ama')).toBe(true)
  })

  it('refuses an access key, even its owner’s', async () => {
    const h = await install()
    const key = await h.seed.key('k-org', 'u-ama', { level: 'organization' }, {})
    const statuses = await callAll(h, (init) => ({ ...init, ...key }))
    expect(new Set(Object.values(statuses))).toEqual(new Set([403]))
  })
})

describe('the General tab', () => {
  it('reads the settings, the owner count and what the environment turns on', async () => {
    const h = await install({ accountProviders: { github: true, google: false, emailLink: true } })
    const res = await h.app.request('/api/ext/instance/settings', h.as('u-ama'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      signups: 'open',
      allowedDomains: [],
      orgCreation: 'anyone',
      requireSecondStep: false,
      owners: 1,
      signInMethods: { github: true, google: false, emailLink: true },
    })
  })

  it('saves a change and shows it to everyone at once', async () => {
    const h = await install()
    // The rules are cached: the save must not wait the cache out.
    await h.app.request('/api/instance')
    const res = await patch(h, 'u-ama', {
      signups: 'invited',
      allowedDomains: ['Acme.test', '@acme.test', 'acme.dev'],
      orgCreation: 'owners',
      requireSecondStep: false,
      disabledFeatures: ['playground', 'docs'],
      setupDone: true,
    })
    expect(res.status).toBe(200)
    const settings = await (await h.app.request('/api/ext/instance/settings', h.as('u-ama'))).json()
    expect(settings).toMatchObject({
      signups: 'invited',
      allowedDomains: ['acme.test', 'acme.dev'],
      orgCreation: 'owners',
    })
    const features = await (await h.app.request('/api/ext/instance/features', h.as('u-ama'))).json()
    expect(features.disabledFeatures).toEqual(['playground', 'docs'])
    // The page never reads it: first-run setup is the public rules' to say.
    expect(settings).not.toHaveProperty('setupDone')
    expect(await (await h.app.request('/api/instance')).json()).toEqual({
      features: ['instance'],
      disabled: ['playground', 'docs'],
      ext: {
        instance: {
          signups: 'invited',
          orgCreation: 'owners',
          requireSecondStep: false,
          setupDone: true,
          auditLog: true,
        },
      },
    })
  })

  it('keeps what a change does not name', async () => {
    const h = await install()
    await patch(h, 'u-ama', { signups: 'invited', allowedDomains: ['acme.test'] })
    await patch(h, 'u-ama', { orgCreation: 'owners' })
    expect(await h.store.getRules()).toMatchObject({
      signups: 'invited',
      allowedDomains: ['acme.test'],
      orgCreation: 'owners',
      setupAt: null,
    })
  })

  it.each([
    [
      'a domain that is not one',
      { allowedDomains: ['acme.test', 'nope'] },
      /"nope" is not a domain/,
    ],
    ['a switch owners may not flip', { disabledFeatures: ['connections.ui'] }, null],
    ['the Cloud switch', { disabledFeatures: ['instance.settings'] }, null],
    ['an unknown field', { instanceOwner: true }, null],
    ['setup undone', { setupDone: false }, null],
    [
      'pasted tokens off with no OAuth to connect through',
      { disabledFeatures: ['connections.apiTokens'] },
      /OAuth/,
    ],
  ] as [string, unknown, RegExp | null][])('refuses %s', async (_label, body, message) => {
    const h = await install()
    const res = await patch(h, 'u-ama', body)
    expect(res.status).toBe(400)
    if (message) expect((await res.json()).error).toMatch(message)
    expect(await h.store.getRules()).toMatchObject({
      allowedDomains: [],
      disabledFeatures: [],
    })
  })

  it('lists a switch the install turned off at startup as off and locked', async () => {
    const h = await install({ disabledFeatures: ['docs'] })
    await patch(h, 'u-ama', { disabledFeatures: ['playground'] })
    const settings = await (await h.app.request('/api/ext/instance/features', h.as('u-ama'))).json()
    expect(settings.lockedSwitches.docs).toEqual({ reason: expect.any(String), on: false })
    expect((await (await h.app.request('/api/instance')).json()).disabled).toEqual([
      'docs',
      'playground',
    ])
  })
})

describe('the Platform settings tab', () => {
  it('reads the built-in logging default before an owner changes it', async () => {
    const h = await install()
    const res = await h.app.request('/api/ext/instance/platform', h.as('u-ama'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      cloudflare: {
        logging: {
          logs: true,
          traces: true,
          keepLogs: false,
          keepTraces: false,
          invocationLogs: true,
        },
      },
    })
  })

  it('saves the five switches for every deploy, at once', async () => {
    const h = await install()
    // The rules are cached: the save must not wait the cache out.
    await h.rules.settings.deployLogging!()
    const logging = {
      logs: true,
      traces: false,
      keepLogs: true,
      keepTraces: false,
      invocationLogs: false,
    }
    expect((await patchPlatform(h, 'u-ama', { cloudflare: { logging } })).status).toBe(200)
    expect(await h.rules.settings.deployLogging!()).toEqual(logging)
    const read = await (await h.app.request('/api/ext/instance/platform', h.as('u-ama'))).json()
    expect(read.cloudflare.logging).toEqual(logging)
    // Kept in the row, so another process reads them after its cache expires.
    expect((await h.store.getRules())?.cloudflareObservability).toEqual(logging)
  })

  it('goes back to the built-in default when its values are saved', async () => {
    const h = await install()
    const kept = { ...LOGGING, keepLogs: true }
    expect((await patchPlatform(h, 'u-ama', { cloudflare: { logging: kept } })).status).toBe(200)
    expect((await patchPlatform(h, 'u-ama', { cloudflare: { logging: LOGGING } })).status).toBe(200)
    // Stored as "the built-in default", so a release that changes it reaches this install.
    expect((await h.store.getRules())?.cloudflareObservability).toBeNull()
    expect(await h.rules.settings.deployLogging!()).toBeNull()
  })

  it.each([
    ['a switch left out', { logs: true, traces: true, keepLogs: false, keepTraces: false }],
    ['a switch that is not on or off', { ...LOGGING, logs: 'yes' }],
    ['a key it does not have', { ...LOGGING, sampling: 1 }],
  ])('refuses %s', async (_label, logging) => {
    const h = await install()
    const res = await patchPlatform(h, 'u-ama', { cloudflare: { logging } })
    expect(res.status).toBe(400)
    expect((await h.store.getRules())?.cloudflareObservability).toBeNull()
  })
})

describe('the Features tab', () => {
  it('answers the chosen registry to anyone, for the web server’s image policy', async () => {
    const h = await install()
    const ask = async () => (await h.app.request('/api/instance')).json()
    expect(await ask()).not.toHaveProperty('registryUrl')
    await patch(h, 'u-ama', { registryUrl: 'https://nodes.example.com' })
    expect(await ask()).toMatchObject({ registryUrl: 'https://nodes.example.com' })
  })

  it('names a registry an owner chose on every organization’s Marketplace', async () => {
    const registry = {
      getIndex: async () => ({ version: 1, updatedAt: '', nodes: [] }),
      getNodeBundle: async () => {
        throw new Error('not used')
      },
    } as unknown as NonNullable<Options>['remoteNodeRegistry']
    const h = await install({ remoteNodeRegistry: registry })
    const market = async () =>
      (await h.app.request('/api/marketplace?organizationId=org-acme', h.as('u-ben'))).json()
    expect(await market()).toMatchObject({ chosenRegistry: null })
    await patch(h, 'u-ama', { registryUrl: 'https://nodes.example.com/r' })
    expect(await market()).toMatchObject({ chosenRegistry: 'nodes.example.com/r' })
  })

  it('reads the switches, the audit log, the registry and its configured default', async () => {
    const h = await install()
    const res = await h.app.request('/api/ext/instance/features', h.as('u-ama'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      disabledFeatures: [],
      auditLog: true,
      registryUrl: null,
      owners: 1,
      // No Cloudflare OAuth here: pasted tokens are the only way in, so they stay on.
      lockedSwitches: {
        'connections.apiTokens': { reason: expect.stringMatching(/OAuth/), on: true },
      },
      defaultRegistryUrl: expect.stringMatching(/^https:\/\//),
      nodeLimit: null,
      defaultNodeLimit: 100,
    })
  })

  it('sets the node limit within its bounds, which saves then follow, and goes back to the configured one', async () => {
    const h = await install()
    await h.seed.project('p-1', 'org-acme', 'Project 1', 'project-1')
    await h.seed.workspace('ws-1', 'p-1', 'Default', 'default')
    await h.seed.workflow('wf-1', 'p-1', 'ws-1', 'Big')
    const steps = Array.from({ length: 101 }, (_, i) => ({
      id: `s${i}`,
      type: 'step',
      name: `Step ${i}`,
      position: { x: 0, y: 0 },
      version: '1.0.0',
      data: { code: 'return 1;' },
    }))
    const ir = {
      metadata: { name: 'Big', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      nodes: steps,
      edges: steps.slice(1).map((step, i) => ({ id: `e${i}`, source: `s${i}`, target: step.id })),
      entryNodeId: 's0',
    }
    const save = () =>
      h.app.request('/api/workflows/wf-1/versions?projectId=p-1', h.as('u-ama', h.json({ ir })))
    expect((await save()).status).toBe(422)

    expect((await patch(h, 'u-ama', { nodeLimit: 150 })).status).toBe(200)
    expect(await h.rules.settings.nodeLimit!('org-acme')).toBe(150)
    const features = await (await h.app.request('/api/ext/instance/features', h.as('u-ama'))).json()
    expect(features).toMatchObject({ nodeLimit: 150, defaultNodeLimit: 100 })
    expect((await save()).status).toBe(201)

    expect((await patch(h, 'u-ama', { nodeLimit: null })).status).toBe(200)
    expect(await h.rules.settings.nodeLimit!('org-acme')).toBeNull()
  })

  it.each([49, 301, 150.5])('refuses %s as the node limit', async (nodeLimit) => {
    const h = await install()
    const res = await patch(h, 'u-ama', { nodeLimit })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'The node limit must be a whole number from 50 to 300.',
      field: 'nodeLimit',
    })
    expect((await h.store.getRules())?.nodeLimit).toBeNull()
  })

  it('saves a registry, then goes back to the configured one', async () => {
    const h = await install()
    expect(
      (await patch(h, 'u-ama', { registryUrl: 'https://Nodes.Example.com/registry/' })).status,
    ).toBe(200)
    expect(await h.rules.settings.registryUrl!()).toBe('https://nodes.example.com/registry')
    const features = await (await h.app.request('/api/ext/instance/features', h.as('u-ama'))).json()
    expect(features.registryUrl).toBe('https://nodes.example.com/registry')
    expect((await patch(h, 'u-ama', { registryUrl: null })).status).toBe(200)
    expect(await h.rules.settings.registryUrl!()).toBeNull()
  })

  it.each([
    ['plain http', 'http://nodes.example.com', /https/],
    ['a private address', 'https://192.168.1.4/registry', /private network/],
    ['the cloud metadata address', 'https://169.254.169.254', /private network/],
    ['a sign-in in the address', 'https://me:pw@nodes.example.com', /https/],
  ])('refuses %s as the registry', async (_label, registryUrl, message) => {
    const h = await install()
    const res = await patch(h, 'u-ama', { registryUrl })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(message)
    expect((await h.store.getRules())?.registryUrl).toBeNull()
  })

  it('turns the audit log off and on, and says so to everyone', async () => {
    const h = await install()
    expect((await patch(h, 'u-ama', { auditLog: false })).status).toBe(200)
    expect(await h.rules.settings.auditOn!()).toBe(false)
    expect((await (await h.app.request('/api/instance')).json()).ext.instance.auditLog).toBe(false)
    await patch(h, 'u-ama', { auditLog: true })
    expect(await h.rules.settings.auditOn!()).toBe(true)
  })
})

describe('the Owners tab', () => {
  it('lists owners with the viewer marked, and nothing but what a row shows', async () => {
    const h = await install()
    const res = await h.app.request('/api/ext/instance/owners', h.as('u-ama'))
    expect(await res.json()).toEqual({
      owners: [{ id: 'u-ama', name: 'Ama Mensah', email: 'ama@acme.test', image: null, you: true }],
      invites: [],
    })
  })

  it('adds an existing account by its address, in any case', async () => {
    const h = await install()
    const res = await h.app.request(
      '/api/ext/instance/owners',
      h.as('u-ama', h.json({ email: 'Ben@Acme.test' })),
    )
    expect(res.status).toBe(201)
    expect((await res.json()).owner).toMatchObject({ id: 'u-ben', you: false })
    expect((await h.store.ownerStanding('u-nobody', 'ben@acme.test')).byEmail).toBe(true)
    expect(h.sent.rendered).toEqual([])
  })

  it('invites an address no account has, lists it, renews it, and withdraws it', async () => {
    const h = await install()
    const invite = () =>
      h.app.request('/api/ext/instance/owners', h.as('u-ama', h.json({ email: 'New@Else.test' })))
    const res = await invite()
    expect(res.status).toBe(201)
    const { invite: first, emailed } = await res.json()
    expect(emailed).toBe(true)
    expect(h.sent.rendered).toEqual([
      expect.objectContaining({ to: 'new@else.test', subject: expect.any(String) }),
    ])
    expect(h.sent.rendered[0]!.text).toContain('http://web.test/sign-in')
    expect(first).toEqual({
      email: 'new@else.test',
      invitedAt: expect.any(String),
      expiresAt: expect.any(String),
    })
    expect(Date.parse(first.expiresAt) - Date.parse(first.invitedAt)).toBe(OWNER_INVITE_TTL_MS)
    expect((await invite()).status).toBe(201)
    expect(h.sent.rendered).toHaveLength(2)
    const list = await (await h.app.request('/api/ext/instance/owners', h.as('u-ama'))).json()
    expect(list.invites).toEqual([
      { ...first, invitedAt: expect.any(String), expiresAt: expect.any(String) },
    ])
    expect(list.owners.map((o: { id: string }) => o.id)).toEqual(['u-ama'])
    const gone = await h.app.request(
      '/api/ext/instance/owner-invites/NEW%40else.test',
      h.as('u-ama', { method: 'DELETE' }),
    )
    expect(gone.status).toBe(200)
    const again = await h.app.request(
      '/api/ext/instance/owner-invites/new%40else.test',
      h.as('u-ama', { method: 'DELETE' }),
    )
    expect(again.status).toBe(404)
  })

  it('saves the invite but says it wasn’t emailed when the send fails', async () => {
    const h = await install()
    h.emails.sendRendered = async () => {
      throw new Error('mail provider down')
    }
    const res = await h.app.request(
      '/api/ext/instance/owners',
      h.as('u-ama', h.json({ email: 'new@else.test' })),
    )
    expect(res.status).toBe(201)
    expect((await res.json()).emailed).toBe(false)
    expect((await h.store.ownerStanding('u-nobody', 'new@else.test')).byEmail).toBe(true)
  })

  it('lets nobody but an owner see or withdraw an invite', async () => {
    const h = await install()
    await h.store.addOwner('u-ama', 'new@else.test', 60_000)
    // Ownership is the database's to say: the statements check it.
    const list = await h.app.request('/api/ext/instance/owners', h.as('u-ben'))
    expect(list.status).toBe(403)
    const res = await h.app.request(
      '/api/ext/instance/owner-invites/new%40else.test',
      h.as('u-ben', { method: 'DELETE' }),
    )
    expect(res.status).toBe(403)
    expect((await h.store.listOwners('u-ama'))?.invites).toHaveLength(1)
    expect(await h.store.addOwner('u-ben', 'other@else.test', 60_000)).toBeNull()
  })

  it('removes an owner, but never the last one', async () => {
    const h = await install()
    await h.store.addOwner('u-ama', 'ben@acme.test', 60_000)
    const gone = await h.app.request(
      '/api/ext/instance/owners/u-ben',
      h.as('u-ama', { method: 'DELETE' }),
    )
    expect(gone.status).toBe(200)
    const last = await h.app.request(
      '/api/ext/instance/owners/u-ama',
      h.as('u-ama', { method: 'DELETE' }),
    )
    expect(last.status).toBe(409)
    expect((await last.json()).error).toBe(LAST_INSTANCE_OWNER)
    expect(await h.store.isOnlyOwner('u-ama')).toBe(true)
    const again = await h.app.request(
      '/api/ext/instance/owners/u-ben',
      h.as('u-ama', { method: 'DELETE' }),
    )
    expect(again.status).toBe(404)
  })
})

describe('what owners change, in every organization’s log', () => {
  it('records settings and owner changes, even with the audit log turned off', async () => {
    const h = await install()
    await h.seed.org('org-globex', 'Globex', 'globex')
    await patch(h, 'u-ama', { auditLog: false })
    await patch(h, 'u-ama', { signups: 'invited', allowedDomains: ['acme.test'] })
    await h.app.request(
      '/api/ext/instance/owners',
      h.as('u-ama', h.json({ email: 'ben@acme.test' })),
    )
    await h.app.request(
      '/api/ext/instance/owners',
      h.as('u-ama', h.json({ email: 'Boss@Globex.test' })),
    )
    await h.app.request(
      '/api/ext/instance/owner-invites/boss@globex.test',
      h.as('u-ama', { method: 'DELETE' }),
    )
    await h.app.request('/api/ext/instance/owners/u-ben', h.as('u-ama', { method: 'DELETE' }))
    const rows = await h.db
      .select({
        org: h.schema.auditEvents.organizationId,
        event: h.schema.auditEvents.event,
        actor: h.schema.auditEvents.actorName,
        action: h.schema.auditEvents.action,
        target: h.schema.auditEvents.target,
        detail: h.schema.auditEvents.detail,
      })
      .from(h.schema.auditEvents)
      .where(eq(h.schema.auditEvents.organizationId, 'org-globex'))
    // Globex has no owner in it, and still hears of every change.
    expect(rows.map(({ org: _org, ...row }) => row)).toEqual([
      {
        event: 'instance.update',
        actor: 'Ama Mensah',
        action: 'changed the instance settings of',
        target: 'this instance',
        detail: 'Audit log: off · Dashboard',
      },
      {
        event: 'instance.update',
        actor: 'Ama Mensah',
        action: 'changed the instance settings of',
        target: 'this instance',
        detail: 'Sign-ups: invited only · Allowed domains: acme.test · Dashboard',
      },
      expect.objectContaining({ event: 'instance.owner_add', target: 'Ben Okoro' }),
      expect.objectContaining({ event: 'instance.owner_invite', target: 'someone at globex.test' }),
      expect.objectContaining({
        event: 'instance.owner_invite_withdraw',
        target: 'someone at globex.test',
      }),
      expect.objectContaining({ event: 'instance.owner_remove', target: 'Ben Okoro' }),
    ])
  })
})

describe('an instance that requires a second step', () => {
  async function required() {
    const h = await install()
    await h.db
      .update(h.schema.user)
      .set({ twoFactorEnabled: true })
      .where(eq(h.schema.user.id, 'u-ama'))
    h.people.get('u-ama')!.twoFactorEnabled = true
    expect((await patch(h, 'u-ama', { requireSecondStep: true })).status).toBe(200)
    return h
  }

  it('can’t be turned on by an owner who has no second step: they would be shut out', async () => {
    const h = await install()
    const res = await patch(h, 'u-ama', { requireSecondStep: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/your own account first/)
    expect((await h.store.getRules())?.requireSecondStep).toBe(false)
    // Still an owner's refusal only: anyone else hears what they always do.
    expect((await patch(h, 'u-ben', { requireSecondStep: true })).status).toBe(403)
  })

  it('asks someone with none to add one before anything else, their account aside', async () => {
    const h = await required()
    const res = await h.app.request('/api/projects', h.as('u-ben'))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: SECOND_STEP_SETUP_REQUIRED })
    expect((await h.app.request('/api/account/page/profile', h.as('u-ben'))).status).toBe(200)
    expect((await h.app.request('/api/scope', h.as('u-ben'))).status).not.toBe(403)
  })

  it('still tells an owner with none that they own the install, and nothing more', async () => {
    const h = await required()
    await h.store.addOwner('u-ama', 'ben@acme.test', 60_000)
    const me = await h.app.request('/api/ext/instance/me', h.as('u-ben'))
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({ owner: true })
    expect((await h.app.request('/api/ext/instance/settings', h.as('u-ben'))).status).toBe(403)
    expect((await h.app.request('/api/ext/instance/me/x', h.as('u-ben'))).status).toBe(403)
    const write = await h.app.request('/api/ext/instance/me', h.as('u-ben', { method: 'POST' }))
    expect(await write.json()).toMatchObject({ code: SECOND_STEP_SETUP_REQUIRED })
  })

  it('lets them through once they have an authenticator app or a passkey', async () => {
    const h = await required()
    h.people.get('u-ben')!.twoFactorEnabled = true
    expect((await h.app.request('/api/projects', h.as('u-ben'))).status).not.toBe(403)
    h.people.get('u-ben')!.twoFactorEnabled = false
    await h.db.insert(h.schema.passkey).values({
      id: 'pk-1',
      name: 'Laptop',
      publicKey: 'pk',
      userId: 'u-ben',
      credentialID: 'cred-1',
      counter: 0,
      deviceType: 'singleDevice',
      backedUp: false,
      createdAt: '2026-11-01T00:00:00.000Z',
    })
    expect((await h.app.request('/api/projects', h.as('u-ben'))).status).not.toBe(403)
  })

  it('never asks an access key', async () => {
    const h = await required()
    const key = await h.seed.key(
      'k-org',
      'u-ben',
      { level: 'organization' },
      { projects: ['read'] },
    )
    expect((await h.app.request('/api/projects', key)).status).not.toBe(403)
  })

  it('asks nobody while the rule is off', async () => {
    const h = await install()
    expect((await h.app.request('/api/projects', h.as('u-ben'))).status).not.toBe(403)
  })
})

describe('pasted Cloudflare tokens, the only way to connect without OAuth', () => {
  it('shows the switch off and locked when the install’s configuration turned it off', async () => {
    const h = await install({ disabledFeatures: ['connections.apiTokens'] })
    const settings = await (await h.app.request('/api/ext/instance/features', h.as('u-ama'))).json()
    expect(settings.lockedSwitches['connections.apiTokens']).toMatchObject({ on: false })
  })

  it('come back on when OAuth is removed after an owner switched them off', async () => {
    const h = await install()
    // Saved while the install had Cloudflare OAuth; it has none now.
    await h.store.updateSettings(
      'u-ama',
      { disabledFeatures: ['connections.apiTokens', 'docs'] },
      new Date(),
    )
    h.rules.clear()
    expect((await (await h.app.request('/api/instance')).json()).disabled).toEqual(['docs'])
    const settings = await (await h.app.request('/api/ext/instance/features', h.as('u-ama'))).json()
    expect(settings.disabledFeatures).toEqual(['docs'])
    // What the page sends back for another switch saves, and drops the dead entry.
    const res = await patch(h, 'u-ama', {
      disabledFeatures: [...settings.disabledFeatures, 'playground'],
    })
    expect(res.status).toBe(200)
    expect((await h.store.getRules())?.disabledFeatures).toEqual(['docs', 'playground'])
  })
})

describe('inviting someone the allowed domains leave out', () => {
  const invite = (h: SqliteApp, email: string) =>
    h.app.request(
      '/api/invitations?org=acme',
      h.as('u-ama', h.json({ emails: [email], role: 'member', places: [] })),
    )

  it('is refused with the address, and no invitation is made', async () => {
    const h = await install()
    await patch(h, 'u-ama', { allowedDomains: ['acme.test'] })
    const res = await invite(h, 'kofi@other.io')
    expect(res.status).toBe(422)
    expect(JSON.stringify(await res.json())).toContain('kofi@other.io is outside')
    const list = await (await h.app.request('/api/invitations?org=acme', h.as('u-ama'))).json()
    expect(list.data).toEqual([])
  })

  it('goes through for an allowed address', async () => {
    const h = await install()
    await patch(h, 'u-ama', { allowedDomains: ['acme.test'] })
    expect((await invite(h, 'kofi@acme.test')).status).toBeLessThan(300)
  })
})
