import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrizzleDatabaseAdapter } from '../../index.js'
import type { TokenCrypto } from '../../crypto.js'
import type { NewAlert } from '../../notification-channel-types.js'
import { seed } from '../../__tests__/fixtures/workspaces-db.js'
import { INSTANCE_CHANNELS, InstanceNotifications, InstanceStore } from '../index.js'
import {
  d1InstanceHarness,
  pgInstanceHarness,
  sqliteInstanceHarness,
  type InstanceHarness,
} from './fixtures/instance-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const START = Date.parse('2026-12-26T12:00:00.000Z')
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString()
const ACME = 'org-acme'
const GLOBEX = 'org-globex'

const crypto: TokenCrypto = {
  encrypt: async (text) => `enc:${text}`,
  decrypt: async (text) => text.slice(4),
  digest: async (text) => text,
}

describe.each([
  ['sqlite', sqliteInstanceHarness, 'sqlite'],
  ['pg', pgInstanceHarness, 'pg'],
  ['d1', d1InstanceHarness, 'sqlite'],
] as const)('instance channels on %s', (_name, makeHarness, dialect) => {
  let h: InstanceHarness
  let db: DrizzleDatabaseAdapter
  let shared: InstanceNotifications
  let salt = 0

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    db = new DrizzleDatabaseAdapter(h.db, h.schema, { dialect, tokenCrypto: crypto })
    shared = new InstanceNotifications(h.db, dialect, crypto)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const add = (
    id: string,
    {
      channels = shared.channels,
      owner = INSTANCE_CHANNELS,
      ...over
    }:
      | Record<string, never>
      | {
          channels?: InstanceNotifications['channels']
          owner?: string
          kind?: string
          target?: string
          limit?: number
          firstAlerts?: string[]
        } = {},
  ) =>
    channels.create({
      id,
      organizationId: owner,
      kind: 'slack',
      name: id,
      target: '{}',
      secrets: '{}',
      createdBy: 'u-ama',
      now: at(-60),
      limit: 50,
      firstAlerts: [],
      ...over,
    })

  async function save(
    kind: string,
    steps: string[][],
    { channels = shared.channels, owner = INSTANCE_CHANNELS, off = false } = {},
  ) {
    const { version } = await channels.ruleOptions(owner, kind)
    return channels.saveRule(owner, kind, { opened: version, version: `v${++salt}`, steps, off })
  }

  const saveOwn = (kind: string, steps: string[][], off = false) =>
    save(kind, steps, { channels: db.notificationChannels, owner: ACME, off })

  const alert = (id: string, over: Partial<NewAlert> = {}): NewAlert => ({
    id,
    organizationId: ACME,
    kind: 'run.failed',
    groupKey: `group:${id}`,
    facts: '{}',
    now: at(0),
    deadline: at(30),
    hourlyLimit: 60,
    hourAgo: at(-60),
    hourlyEmailLimit: 500,
    ...over,
  })

  const claim = () => shared.alerts.claim({ now: at(0), leaseUntil: at(2), limit: 20 })

  it('takes an alert only while its organization chose nothing for that kind', async () => {
    await add('platform')
    await save('run.failed', [['platform']])
    await add('ops', { channels: db.notificationChannels, owner: ACME })
    expect(await shared.alerts.store(alert('default'))).toBe(true)

    await saveOwn('run.failed', [['ops']])
    expect(await shared.alerts.store(alert('own'))).toBe(false)
    expect(await shared.alerts.store(alert('other', { organizationId: GLOBEX }))).toBe(true)
    // A switched-off channel of its own is still its choice.
    await db.notificationChannels.update(ACME, 'ops', { enabled: false, now: at(0) })
    expect(await shared.alerts.store(alert('own-off'))).toBe(false)
    // Deleting its last channel puts the alert back on the default.
    await db.notificationChannels.delete(ACME, 'ops')
    expect(await shared.alerts.store(alert('back'))).toBe(true)

    await saveOwn('run.failed', [], true)
    expect(await shared.alerts.store(alert('nothing'))).toBe(false)
    await saveOwn('run.failed', [])
    expect(await shared.alerts.store(alert('again'))).toBe(true)
    expect(await shared.alerts.store(alert('again-2', { groupKey: 'group:again' }))).toBe(false)
  })

  it('knows whether failures without a channel of their own reach anyone, for owners alone', async () => {
    const store = new InstanceStore(h.db, dialect)
    await h.db.insert(h.instance.instanceOwners).values({ userId: 'u-ama', createdAt: at(-60) })
    expect(await store.failuresUnheard('u-ama')).toBe(true)
    expect(await store.failuresUnheard('u-dan')).toBe(false)
    await add('platform', { firstAlerts: ['run.failed'] })
    expect(await store.failuresUnheard('u-ama')).toBe(false)
    await shared.channels.update(INSTANCE_CHANNELS, 'platform', { enabled: false, now: at(0) })
    expect(await store.failuresUnheard('u-ama')).toBe(true)
    await h.db.delete(h.schema.deployments)
    expect(await store.failuresUnheard('u-ama')).toBe(false)
  })

  it('says whose alert it sends, and takes one that is no organization’s', async () => {
    await add('platform')
    await save('run.failed', [['platform']])
    await save('instance.changed', [['platform']])
    await shared.alerts.store(alert('one'))
    const none = { organizationId: null, kind: 'instance.changed' }
    expect(await db.alerts.store(alert('two', none))).toBe(false)
    expect(await shared.alerts.store(alert('two', none))).toBe(true)
    const names = (await claim()).map((d) => [d.messageId, d.organizationName, d.shared])
    expect(names.sort()).toEqual([
      ['one', 'Acme', true],
      ['two', null, true],
    ])
    expect(await shared.alerts.messages(INSTANCE_CHANNELS, 'platform', 10)).toHaveLength(2)
  })

  it('counts the hourly limit for each organization, and email for all of them', async () => {
    await add('platform')
    await add('mail', { kind: 'email', target: '{"addresses":["a@x.co","b@x.co"]}' })
    await save('run.failed', [['platform', 'mail']])
    const store = (id: string, organizationId: string) =>
      shared.alerts.store(alert(id, { organizationId, hourlyLimit: 2, hourlyEmailLimit: 5 }))
    for (const id of ['a1', 'a2', 'a3']) await store(id, ACME)
    await store('g1', GLOBEX)
    const status = async (channel: string) =>
      Object.fromEntries(
        (await shared.alerts.messages(INSTANCE_CHANNELS, channel, 10)).map((m) => [
          m.messageId,
          m.status,
        ]),
      )
    expect(await status('platform')).toEqual({
      a1: 'waiting',
      a2: 'waiting',
      a3: 'held_back',
      g1: 'waiting',
    })
    expect((await status('mail')).g1).toBe('over_limit')
  })

  it('finds expiring keys of organizations that chose nothing', async () => {
    await add('platform')
    await save('api_key.expiring', [['platform']])
    await h.db.insert(h.schema.apiKeys).values({
      id: 'key-1',
      organizationId: ACME,
      level: 'organization',
      name: 'CI',
      keyHash: 'hash',
      keyPrefix: 'as_',
      scopes: '[]',
      createdBy: 'u-ama',
      createdAt: at(-60),
      expiresAt: at(60 * 24 * 3),
    })
    const check = {
      alert: 'api_key.expiring',
      now: at(0),
      warnBefore: at(60 * 24 * 7),
      lastWarnBefore: at(60 * 24),
      limit: 10,
    }
    expect((await shared.alerts.expiringKeys(check)).map((k) => k.name)).toEqual(['CI'])
    await saveOwn('api_key.expiring', [], true)
    expect(await shared.alerts.expiringKeys(check)).toEqual([])

    // Told once, through whichever channels it used then.
    await saveOwn('api_key.expiring', [])
    const [due] = await shared.alerts.expiringKeys(check)
    const warning = { kind: 'api_key.expiring', groupKey: due!.groupKey }
    expect(await shared.alerts.store(alert('warned', warning))).toBe(true)
    await add('ops', { channels: db.notificationChannels, owner: ACME })
    await saveOwn('api_key.expiring', [['ops']])
    expect(await db.alerts.expiringKeys(check)).toEqual([])
    expect(await db.alerts.store(alert('again', warning))).toBe(false)
  })

  it('leaves an alert told through an organization’s own channel alone', async () => {
    await add('platform', { firstAlerts: ['run.failed'] })
    await add('ops', {
      channels: db.notificationChannels,
      owner: ACME,
      firstAlerts: ['run.failed'],
    })
    const same = { groupKey: 'one-hour' }
    expect(await db.alerts.store(alert('own', same))).toBe(true)
    await saveOwn('run.failed', [])
    expect(await shared.alerts.store(alert('default', same))).toBe(false)
    expect(await claim()).toEqual([])
  })

  it('goes back to the default once a first channel added over “Send nothing” is deleted', async () => {
    await saveOwn('run.failed', [], true)
    const { version } = await db.notificationChannels.ruleOptions(ACME, 'run.failed')
    await add('ops', {
      channels: db.notificationChannels,
      owner: ACME,
      firstAlerts: ['run.failed'],
    })
    const now = await db.notificationChannels.ruleOptions(ACME, 'run.failed')
    expect(now.off).toBe(false)
    expect(now.version).not.toBe(version)
    // A later channel is no first one: what sends nothing stays so.
    await saveOwn('call.failed', [], true)
    await add('late', {
      channels: db.notificationChannels,
      owner: ACME,
      firstAlerts: ['call.failed'],
    })
    expect((await db.notificationChannels.ruleOptions(ACME, 'call.failed')).off).toBe(true)
    await db.notificationChannels.delete(ACME, 'ops')
    await add('platform', { firstAlerts: ['run.failed'] })
    expect(await shared.alerts.store(alert('back'))).toBe(true)
  })

  it('answers and changes nothing for someone who owns the instance no more', async () => {
    const mine = shared.ownedBy('u-ama')
    const OWNER = INSTANCE_CHANNELS
    await h.db.insert(h.instance.instanceOwners).values({ userId: 'u-ama', createdAt: at(-60) })
    expect(await add('platform', { channels: mine.channels, firstAlerts: ['run.failed'] })).toBe(
      true,
    )
    await shared.alerts.store(alert('one'))
    expect(await mine.channels.list(OWNER)).toHaveLength(1)
    expect(await mine.alerts.messages(OWNER, 'platform', 10)).toHaveLength(1)

    await h.db.delete(h.instance.instanceOwners)
    expect(await mine.channels.list(OWNER)).toEqual([])
    expect(await mine.channels.details(OWNER, 'platform')).toBeNull()
    expect(await mine.channels.forWriting(OWNER, 'platform')).toBeNull()
    expect(await mine.channels.rules(OWNER)).toEqual([])
    expect((await mine.channels.ruleOptions(OWNER, 'run.failed')).channels).toEqual([])
    expect(await mine.channels.uses(OWNER, 'platform')).toEqual([])
    expect(await mine.alerts.messages(OWNER, 'platform', 10)).toEqual([])
    expect(await add('mine', { channels: mine.channels })).toBe(false)
    const off = { enabled: false, now: at(0) }
    expect(await mine.channels.update(OWNER, 'platform', off)).toBe(false)
    expect(await mine.channels.delete(OWNER, 'platform')).toBeNull()
    const none = { opened: null, version: 'taken', steps: [] }
    expect(await mine.channels.saveRule(OWNER, 'run.failed', none)).toBe(false)
    expect(await mine.channels.saveRule(OWNER, 'call.failed', none)).toBe(false)
    expect(await shared.channels.rules(OWNER)).toMatchObject([
      { kind: 'run.failed', channel: { id: 'platform', enabled: true } },
    ])
  })

  it('has mail of its own for the instance, and gives none back for a deleted organization', async () => {
    await add('mail', { kind: 'email', target: '{"addresses":["a@x.co","b@x.co"]}' })
    await save('run.failed', [['mail']])
    await save('instance.changed', [['mail']])
    const limits = { hourlyEmailLimit: 4, hourlyEmailShare: 2 }
    const store = (id: string, organizationId: string | null, kind = 'run.failed') =>
      shared.alerts.store(alert(id, { organizationId, kind, ...limits }))
    const sent = async () =>
      Object.fromEntries(
        (await shared.alerts.messages(INSTANCE_CHANNELS, 'mail', 10)).map((m) => [
          m.messageId,
          m.status,
        ]),
      )
    const fresh = (id: string) =>
      h.db.insert(h.schema.organization).values({ id, name: id, slug: id, createdAt: at(-60) })
    for (const id of ['org-1', 'org-2', 'org-3']) await fresh(id)
    await store('one', 'org-1')
    await store('two', 'org-2')
    await store('own-1', null, 'instance.changed')
    await store('own-2', null, 'instance.changed')
    await store('own-3', null, 'instance.changed')
    expect(await sent()).toEqual({
      one: 'waiting',
      two: 'waiting',
      'own-1': 'waiting',
      'own-2': 'waiting',
      'own-3': 'over_limit',
    })

    await h.db.delete(h.schema.organization).where(eq(h.schema.organization.id, 'org-1'))
    expect(await sent()).not.toHaveProperty('one')
    await store('three', 'org-3')
    expect((await sent()).three).toBe('over_limit')
    // What it said is gone, so there is nothing left to send or keep.
    expect((await claim()).map((d) => d.messageId).sort()).toEqual(['own-1', 'own-2', 'two'])
    await shared.alerts.purge(at(1))
    expect(await h.db.select().from(h.instance.instanceNotificationDeliveries)).toEqual([])
  })

  it('keeps part of the hour’s email for the other organizations', async () => {
    await add('mail', { kind: 'email', target: '{"addresses":["a@x.co","b@x.co"]}' })
    await save('run.failed', [['mail']])
    const store = (id: string, organizationId: string) =>
      shared.alerts.store(alert(id, { organizationId, hourlyEmailLimit: 6, hourlyEmailShare: 4 }))
    for (const id of ['a1', 'a2', 'a3']) await store(id, ACME)
    for (const id of ['g1', 'g2']) await store(id, GLOBEX)
    const sent = await shared.alerts.messages(INSTANCE_CHANNELS, 'mail', 10)
    expect(Object.fromEntries(sent.map((m) => [m.messageId, m.status]))).toEqual({
      a1: 'waiting',
      a2: 'waiting',
      a3: 'over_limit',
      g1: 'waiting',
      g2: 'over_limit',
    })
  })

  it('keeps, orders, edits and deletes channels as an organization’s are', async () => {
    const added = await Promise.all(
      ['one', 'two', 'three'].map((id) => add(id, { limit: 2, firstAlerts: ['run.failed'] })),
    )
    expect(added.filter(Boolean)).toHaveLength(2)
    expect(await shared.channels.rules(INSTANCE_CHANNELS)).toHaveLength(1)
    const [a, b] = (await shared.channels.list(INSTANCE_CHANNELS)).map((c) => c.id) as [
      string,
      string,
    ]
    expect(await save('run.failed', [[a], [b]])).toBe(true)
    // Another opened before that save.
    const stale = { opened: null, version: 'stale', steps: [] }
    expect(await shared.channels.saveRule(INSTANCE_CHANNELS, 'run.failed', stale)).toBe(false)
    expect(await shared.channels.uses(INSTANCE_CHANNELS, a)).toEqual([
      { kind: 'run.failed', other: b, otherEnabled: true },
    ])
    expect(await shared.alerts.defaults!()).toEqual(['run.failed'])
    await shared.channels.delete(INSTANCE_CHANNELS, a)
    expect(await shared.channels.rules(INSTANCE_CHANNELS)).toMatchObject([
      { position: 1, channel: { id: b } },
    ])
    await shared.channels.update(INSTANCE_CHANNELS, b, { enabled: false, now: at(1) })
    expect(await shared.alerts.defaults!()).toEqual([])
    // None of it is an organization's.
    expect(await db.notificationChannels.list(ACME)).toEqual([])
  })
})
