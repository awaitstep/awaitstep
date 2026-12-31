import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrizzleDatabaseAdapter, NoEncryptionKeyError } from '../index.js'
import type { TokenCrypto } from '../crypto.js'
import type { NewAlert, NewNotificationChannel } from '../notification-channel-types.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const START = Date.parse('2026-12-26T12:00:00.000Z')
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString()
const ACME = 'org-acme'
const GLOBEX = 'org-globex'

let salt = 0
// As the real one, no two encryptions of a text are the same.
const crypto: TokenCrypto = {
  encrypt: async (text) => `enc:${++salt}:${Buffer.from(text).toString('base64')}`,
  decrypt: async (text) => {
    if (!text.startsWith('enc:')) throw new Error('not encrypted')
    return Buffer.from(text.split(':')[2]!, 'base64').toString()
  },
  digest: async (text) => text,
}

const SECRETS = '{"url":"https://hooks.slack.com/services/T0/B0/very-secret"}'

describe.each([
  ['sqlite', sqliteHarness, 'sqlite'],
  ['pg', pgHarness, 'pg'],
  ['d1', d1Harness, 'sqlite'],
] as const)('notification channels on %s', (_name, makeHarness, dialect) => {
  let h: Harness & { dispose?: () => Promise<void> }
  let db: DrizzleDatabaseAdapter

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    db = new DrizzleDatabaseAdapter(h.db, h.schema, { dialect, tokenCrypto: crypto })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  function add(id: string, over: Partial<NewNotificationChannel> = {}) {
    return db.notificationChannels.create({
      id,
      organizationId: ACME,
      kind: 'slack',
      name: id,
      target: '{"savedAt":"2026-12-26"}',
      secrets: SECRETS,
      createdBy: 'u-ama',
      now: at(-60),
      limit: 50,
      firstAlerts: [],
      ...over,
    })
  }

  async function steps(kind: string, organizationId = ACME): Promise<string[][]> {
    const rows = (await db.notificationChannels.rules(organizationId)).filter(
      (r) => r.kind === kind,
    )
    const out: string[][] = []
    for (const row of rows) if (row.channel) (out[row.position - 1] ??= []).push(row.channel.id)
    return out
  }

  const versionOf = async (kind = 'run.failed', organizationId = ACME) =>
    (await db.notificationChannels.ruleOptions(organizationId, kind)).version

  /** As the dialog does: from the version it was opened at, the one there now unless told. */
  async function save(
    order: string[][],
    kind = 'run.failed',
    organizationId = ACME,
    opened?: string | null,
  ) {
    return db.notificationChannels.saveRule(organizationId, kind, {
      opened: opened === undefined ? await versionOf(kind, organizationId) : opened,
      version: `v${++salt}`,
      steps: order,
    })
  }

  function store(id: string, over: Partial<NewAlert> = {}) {
    return db.alerts.store({
      id,
      organizationId: ACME,
      kind: 'run.failed',
      groupKey: `group:${id}`,
      facts: '{"workflow":"Lead enrichment"}',
      now: at(0),
      deadline: at(30),
      hourlyLimit: 60,
      hourAgo: at(-60),
      hourlyEmailLimit: 500,
      ...over,
    })
  }

  const claim = (minute: number, messageId?: string, db_ = db) =>
    db_.alerts.claim({ now: at(minute), leaseUntil: at(minute + 2), limit: 20, messageId })

  const storedOf = async (id: string) =>
    (await db.notificationChannels.forWriting(ACME, id))?.stored ?? ''

  async function finish(
    messageId: string,
    channelId: string,
    minute: number,
    status: 'delivered' | 'failed' | 'waiting',
    nextAt?: string,
    stored?: string,
  ) {
    return db.alerts.finish({
      messageId,
      channelId,
      leaseUntil: at(minute + 2),
      stored: stored ?? (await storedOf(channelId)),
      status,
      error: status === 'delivered' ? null : 'Slack answered 500.',
      nextAt,
      now: at(minute),
    })
  }

  const taken = (rows: { channelId: string }[]) => rows.map((row) => row.channelId).sort()
  const statuses = async (channelId: string) =>
    (await db.alerts.messages(ACME, channelId, 10)).map((row) => row.status)

  it('stores a channel’s secrets encrypted and leaves them out of every read of a page', async () => {
    await add('ops')
    const stored = await h.db.select().from(h.schema.notificationChannels)
    expect(JSON.stringify(stored)).not.toContain('very-secret')
    const page = [
      await db.notificationChannels.list(ACME),
      await db.notificationChannels.details(ACME, 'ops'),
      await db.notificationChannels.rules(ACME),
      await db.notificationChannels.ruleOptions(ACME, 'run.failed'),
    ]
    expect(JSON.stringify(page)).not.toMatch(/very-secret|enc:/)
    expect((await db.notificationChannels.forWriting(ACME, 'ops'))?.secrets).toBe(SECRETS)
  })

  it('saves no channel on a server with no encryption key', async () => {
    const plain = new DrizzleDatabaseAdapter(h.db, h.schema, { dialect })
    await expect(
      plain.notificationChannels.create({
        id: 'ops',
        organizationId: ACME,
        kind: 'slack',
        name: 'ops',
        target: '{}',
        secrets: SECRETS,
        createdBy: 'u-ama',
        now: at(0),
        limit: 50,
        firstAlerts: [],
      }),
    ).rejects.toThrow(NoEncryptionKeyError)
    expect(await h.count('notification_channels')).toBe(0)
  })

  it('keeps one organization’s channels out of another’s reach', async () => {
    await add('ops')
    await add('theirs', { organizationId: GLOBEX })
    await save([['ops']])
    const channels = db.notificationChannels
    expect((await channels.list(GLOBEX)).map((c) => c.id)).toEqual(['theirs'])
    expect(await channels.details(GLOBEX, 'ops')).toBeNull()
    expect(await channels.forWriting(GLOBEX, 'ops')).toBeNull()
    expect(await channels.update(GLOBEX, 'ops', { name: 'x', now: at(1) })).toBe(false)
    expect(await channels.delete(GLOBEX, 'ops')).toBeNull()
    expect(await channels.uses(GLOBEX, 'ops')).toEqual([])
    expect(await db.alerts.messages(GLOBEX, 'ops', 10)).toEqual([])
    // An alert can't name another organization's channel, and the attempt changes nothing.
    expect(await save([['ops'], ['theirs']])).toBe(false)
    expect(await steps('run.failed')).toEqual([['ops']])
  })

  it('stops at the limit, and turns failures on for the first channel alone', async () => {
    const firstAlerts = ['run.failed', 'call.failed']
    const added = await Promise.all([
      add('one', { limit: 2, firstAlerts }),
      add('two', { limit: 2, firstAlerts }),
      add('three', { limit: 2, firstAlerts }),
    ])
    expect(added.filter(Boolean)).toHaveLength(2)
    expect(await db.notificationChannels.rules(ACME)).toHaveLength(2)
    expect(await steps('run.failed')).toHaveLength(1)
  })

  it('refuses a change worked out from a setup that changed meanwhile', async () => {
    await add('ops')
    const read = (await db.notificationChannels.forWriting(ACME, 'ops'))!
    const change = (secrets: string) =>
      db.notificationChannels.update(ACME, 'ops', {
        setup: { target: '{}', secrets, stored: read.stored, clearLast: true },
        now: at(1),
      })
    expect(await change('{"url":"first"}')).toBe(true)
    expect(await change('{"url":"second"}')).toBe(false)
    expect((await db.notificationChannels.forWriting(ACME, 'ops'))?.secrets).toBe('{"url":"first"}')
    // A name or a switch depends on nothing that was read.
    expect(await db.notificationChannels.update(ACME, 'ops', { enabled: false, now: at(2) })).toBe(
      true,
    )
  })

  it('refuses an edit opened before another was saved, and lets a switch go with either', async () => {
    await add('ops')
    const opened = (await db.notificationChannels.details(ACME, 'ops'))!.revision
    const rename = (name: string) =>
      db.notificationChannels.update(ACME, 'ops', { name, opened, now: at(1) })
    expect(await db.notificationChannels.update(ACME, 'ops', { enabled: false, now: at(1) })).toBe(
      true,
    )
    const both = await Promise.all([rename('first'), rename('second')])
    expect(both.filter(Boolean)).toHaveLength(1)
    const now = (await db.notificationChannels.details(ACME, 'ops'))!
    expect(now).toMatchObject({ name: both[0] ? 'first' : 'second', enabled: false })
    expect(now.revision).toBe(opened + 1)
  })

  it('says when a channel’s secrets can’t be read with this key', async () => {
    await add('ops')
    expect((await db.notificationChannels.details(ACME, 'ops'))?.readable).toBe(true)
    await h.db.update(h.schema.notificationChannels).set({ config: 'other-key' })
    expect((await db.notificationChannels.details(ACME, 'ops'))?.readable).toBe(false)
  })

  it('moves backups up only where the deleted channel was a step on its own', async () => {
    for (const id of ['a', 'b', 'c', 'd']) await add(id)
    await save([['a'], ['b', 'c'], ['d']], 'run.failed')
    await save([['a', 'b'], ['c'], ['d']], 'call.failed')
    await save([['b'], ['a'], ['c', 'd']], 'api_key.expiring')
    await save([['b'], ['a']], 'connection.token_invalid')
    expect(await db.notificationChannels.uses(ACME, 'a')).toEqual(
      expect.arrayContaining([
        { kind: 'connection.token_invalid', other: 'b', otherEnabled: true },
        { kind: 'run.failed', other: 'd', otherEnabled: true },
      ]),
    )
    expect(await db.notificationChannels.delete(ACME, 'a')).toEqual({ kind: 'slack', name: 'a' })
    expect(await steps('run.failed')).toEqual([['b', 'c'], ['d']])
    expect(await steps('call.failed')).toEqual([['b'], ['c'], ['d']])
    expect(await steps('api_key.expiring')).toEqual([['b'], ['c', 'd']])
    expect(await steps('connection.token_invalid')).toEqual([['b']])
  })

  it('replaces an alert’s steps, and stops it with none', async () => {
    for (const id of ['a', 'b']) await add(id)
    await save([['a'], ['b']])
    expect(await save([['b']])).toBe(true)
    expect(await steps('run.failed')).toEqual([['b']])
    expect(await save([])).toBe(true)
    expect(await steps('run.failed')).toEqual([])
    expect(await store('m')).toBe(false)
    expect(await h.count('notification_messages')).toBe(0)
  })

  it('keeps an alert that sends nothing apart from one left to a default, without a channel too', async () => {
    const off = (opened: string | null, stopped: boolean) =>
      db.notificationChannels.saveRule(ACME, 'run.failed', {
        opened,
        version: `v${++salt}`,
        steps: [],
        off: stopped,
      })
    expect(await off(null, true)).toBe(true)
    expect(await db.notificationChannels.rules(ACME)).toEqual([
      { kind: 'run.failed', position: 0, version: expect.any(String), channel: null },
    ])
    expect(await db.notificationChannels.rules(GLOBEX)).toEqual([])
    const setup = await db.notificationChannels.ruleOptions(ACME, 'run.failed')
    expect(setup).toMatchObject({ off: true, channels: [] })
    expect(await off(setup.version, false)).toBe(true)
    expect(await db.notificationChannels.rules(ACME)).toEqual([])
  })

  it('refuses steps edited from an alert that was saved meanwhile, even back to none', async () => {
    for (const id of ['a', 'b', 'c']) await add(id)
    // Nobody saved it yet, and two do at once.
    const both = await Promise.all([
      save([['a'], ['b']], 'run.failed', ACME, null),
      save([['c']], 'run.failed', ACME, null),
    ])
    expect(both.filter(Boolean)).toHaveLength(1)
    expect(await steps('run.failed')).toEqual(both[0] ? [['a'], ['b']] : [['c']])
    const opened = await versionOf()
    expect(await save([])).toBe(true)
    expect(await save([['a']], 'run.failed', ACME, opened)).toBe(false)
    expect(await steps('run.failed')).toEqual([])
    // Another alert is another matter.
    expect(await save([['a']], 'call.failed', ACME, null)).toBe(true)
  })

  it('tells one group once, however many raise it at the same time', async () => {
    await add('a')
    await save([['a']])
    const stored = await Promise.all(['m1', 'm2'].map((id) => store(id, { groupKey: 'same' })))
    expect(stored.filter(Boolean)).toHaveLength(1)
    expect(await h.count('notification_deliveries')).toBe(1)
    // The same group in another organization is another alert.
    await add('theirs', { organizationId: GLOBEX })
    await save([['theirs']], 'run.failed', GLOBEX)
    expect(await store('m3', { groupKey: 'same', organizationId: GLOBEX })).toBe(true)
  })

  it('gives a backup its turn only once every channel before it failed for good', async () => {
    for (const id of ['a', 'b', 'c']) await add(id)
    await save([['a', 'b'], ['c']])
    await store('m')
    const first = await claim(0)
    expect(taken(first)).toEqual(['a', 'b'])
    expect(first[0]).toMatchObject({
      attempts: 1,
      late: false,
      settled: false,
      organizationId: ACME,
      organizationName: 'Acme',
      alert: 'run.failed',
      facts: '{"workflow":"Lead enrichment"}',
      channel: { kind: 'slack', enabled: true, secrets: SECRETS },
    })
    await finish('m', 'a', 0, 'failed')
    await finish('m', 'b', 0, 'waiting', at(1))
    expect(await claim(0)).toEqual([])
    expect(taken(await claim(1))).toEqual(['b'])
    await finish('m', 'b', 1, 'failed')
    const backup = await claim(1)
    expect(taken(backup)).toEqual(['c'])
    expect(backup[0]!.settled).toBe(false)
    await finish('m', 'c', 1, 'delivered')
    expect(await claim(29)).toEqual([])
    const rows = await db.notificationChannels.list(ACME)
    expect(rows.map((r) => [r.id, r.lastStatus, r.lastSentAt])).toEqual([
      ['a', 'failed', at(0)],
      ['b', 'failed', at(1)],
      ['c', 'delivered', at(1)],
    ])
  })

  it('says a backup is not needed once a channel before it had the message', async () => {
    for (const id of ['a', 'b']) await add(id)
    await save([['a'], ['b']])
    await store('m')
    await claim(0)
    await finish('m', 'a', 0, 'delivered')
    expect(await claim(0)).toMatchObject([{ channelId: 'b', settled: true }])
  })

  it('gives a delivery to one sender, and to another once the first ran out of time', async () => {
    await add('a')
    await save([['a']])
    await store('m')
    const both = await Promise.all([claim(0), claim(0)])
    expect(both.flat()).toHaveLength(1)
    expect(await claim(1)).toEqual([])
    expect(await claim(2)).toMatchObject([{ channelId: 'a', attempts: 2 }])
    // The first sender's late answer is not the second's.
    await finish('m', 'a', 0, 'failed')
    expect(await statuses('a')).toEqual(['sending'])
    await finish('m', 'a', 2, 'delivered')
    expect(await statuses('a')).toEqual(['delivered'])
  })

  it('names the addresses that are no member’s, and claims with the ones that still are', async () => {
    const addresses = ['Ben@acme.test', 'cleo@globex.test', 'nobody@acme.test']
    const outsiders = async (organizationId: string) =>
      (await db.notificationChannels.outsiders(organizationId, addresses)).sort()
    expect(await outsiders(ACME)).toEqual(['cleo@globex.test', 'nobody@acme.test'])
    expect(await outsiders(GLOBEX)).toEqual(['Ben@acme.test', 'nobody@acme.test'])
    await add('mail', { kind: 'email', target: JSON.stringify({ addresses }) })
    await add('slack')
    await save([['mail', 'slack']])
    await store('m1')
    await store('m2')
    const members = await db.alerts.claim({
      now: at(0),
      leaseUntil: at(2),
      limit: 20,
      messageId: 'm1',
      membersOnly: true,
    })
    const reachable = (rows: typeof members) =>
      Object.fromEntries(rows.map((row) => [row.channelId, row.reachable]))
    expect(reachable(members)).toEqual({ mail: ['Ben@acme.test'], slack: undefined })
    expect(reachable(await claim(0, 'm2'))).toEqual({ mail: undefined, slack: undefined })
  })

  it('gives the next place to an organization with nothing on its way, however old another’s are', async () => {
    await add('a')
    await add('b', { organizationId: GLOBEX })
    await save([['a']])
    await save([['b']], 'run.failed', GLOBEX)
    for (let n = 0; n < 9; n++) await store(`old-${n}`, { now: at(0) })
    await store('late', { organizationId: GLOBEX, now: at(1) })
    const next = async (limit: number) =>
      (await db.alerts.claim({ now: at(1), leaseUntil: at(2), limit })).map((r) => r.channelId)
    expect(await next(4)).toEqual(['a', 'a', 'a', 'a'])
    expect(await next(1)).toEqual(['b'])
    expect(await next(1)).toEqual(['a'])
  })

  it('claims one message’s deliveries when asked for it alone, and marks what is late', async () => {
    await add('a')
    await save([['a']])
    await store('m1')
    await store('m2')
    expect((await claim(0, 'm2')).map((row) => row.messageId)).toEqual(['m2'])
    expect(await claim(30, 'm1')).toMatchObject([{ messageId: 'm1', late: true }])
  })

  it('takes no more than it asked for from a burst after a quiet time', async () => {
    await add('a')
    await save([['a']])
    const all = { hourlyLimit: 10_000 }
    for (let n = 0; n < 300; n++) await store(`old-${n}`, all)
    await h.db.update(h.schema.notificationDeliveries).set({ status: 'delivered', nextAt: null })
    // Then the planner expects next to nothing due.
    if (dialect === 'pg') await h.db.execute('vacuum analyze notification_deliveries')
    for (let n = 0; n < 60; n++) await store(`new-${n}`, all)
    expect(await claim(0)).toHaveLength(20)
    expect(await claim(0)).toHaveLength(20)
  })

  it('holds a channel’s messages back past its hourly limit', async () => {
    await add('a')
    await save([['a']])
    for (const id of ['m1', 'm2', 'm3']) await store(id, { hourlyLimit: 2 })
    expect(await statuses('a')).toEqual(expect.arrayContaining(['held_back', 'waiting', 'waiting']))
    expect(await claim(0)).toHaveLength(2)
    expect(
      await store('m4', { hourlyLimit: 2, now: at(61), hourAgo: at(1), deadline: at(91) }),
    ).toBe(true)
    expect(taken(await claim(61, 'm4'))).toEqual(['a'])
  })

  const mail = (id: string, count: number) =>
    add(id, {
      kind: 'email',
      target: JSON.stringify({
        addresses: Array.from({ length: count }, (_, n) => `${n}@a.test`),
      }),
    })

  it('counts only the kinds an alert shares its hourly limit with', async () => {
    await add('a')
    for (const kind of ['run.failed', 'audit.key', 'audit.danger']) await save([['a']], kind)
    const alone = (id: string, kind: string) =>
      store(id, { kind, hourlyLimit: 1, limitedWith: [kind] })
    for (const id of ['k1', 'k2', 'k3']) await alone(id, 'audit.key')
    await alone('d1', 'audit.danger')
    await store('r1', { hourlyLimit: 1, limitedWith: ['run.failed', 'call.failed'] })
    expect((await claim(0)).map((row) => row.messageId).sort()).toEqual(['d1', 'k1', 'r1'])
    // Left out, every message counts.
    await store('r2', { hourlyLimit: 3 })
    expect(await claim(0, 'r2')).toEqual([])
  })

  it('holds email back past what the whole organization may send in an hour', async () => {
    await mail('mail-1', 3)
    await mail('mail-2', 3)
    await add('slack')
    await save([['mail-1', 'mail-2', 'slack']])
    await save([['mail-1']], 'call.failed')
    // Three addresses fit in five, six do not; Slack is not counted.
    await store('m1', { hourlyEmailLimit: 5 })
    expect(await statuses('mail-1')).toEqual(['waiting'])
    expect(await statuses('mail-2')).toEqual(['over_limit'])
    expect(await statuses('slack')).toEqual(['waiting'])
    // The next alert, of another kind, finds the hour spent.
    await store('m2', { kind: 'call.failed', hourlyEmailLimit: 5 })
    expect(await statuses('mail-1')).toEqual(expect.arrayContaining(['waiting', 'over_limit']))
    // Its backup may still say it, where a channel's own flood stops there.
    await save([['mail-1'], ['slack']], 'call.failed')
    await store('m3', { kind: 'call.failed', hourlyEmailLimit: 5 })
    expect(await claim(0, 'm3')).toMatchObject([{ channelId: 'slack', settled: false }])
    await store('m4', { kind: 'call.failed', hourlyLimit: 0 })
    expect(await claim(0, 'm4')).toEqual([])
  })

  it('counts only the email that is sent, so a backup that still fits gets its turn', async () => {
    await mail('large', 8)
    await mail('medium', 4)
    await mail('small', 2)
    await save([['large'], ['medium'], ['small']])
    // Large never fits; medium does, and then small no longer.
    await store('m1', { hourlyEmailLimit: 5 })
    expect(await claim(0, 'm1')).toMatchObject([{ channelId: 'medium', settled: false }])
    expect(await statuses('large')).toEqual(['over_limit'])
    expect(await statuses('small')).toEqual(['over_limit'])
    // Four are spent: medium no longer fits in seven, and small still does.
    await store('m2', { hourlyEmailLimit: 7 })
    expect(await claim(0, 'm2')).toMatchObject([{ channelId: 'small', settled: false }])
  })

  it('leaves out of the email count a channel held back by its own limit', async () => {
    await mail('a', 3)
    await mail('b', 3)
    await save([['a']], 'call.failed')
    await save([['a', 'b']])
    await store('m1', { kind: 'call.failed' })
    // Three are spent and a is at its own limit, so b's three fit in six.
    await store('m2', { hourlyLimit: 1, hourlyEmailLimit: 6 })
    expect(taken(await claim(0, 'm2'))).toEqual(['b'])
    expect(await statuses('a')).toEqual(expect.arrayContaining(['waiting', 'held_back']))
  })

  it('leaves the status of a channel set up anew alone, whatever an older send says', async () => {
    await add('a')
    await save([['a']])
    await store('m')
    const [sent] = await claim(0)
    const read = (await db.notificationChannels.forWriting(ACME, 'a'))!
    expect(sent!.stored).toBe(read.stored)
    await db.notificationChannels.update(ACME, 'a', {
      setup: { target: '{}', secrets: '{"url":"new"}', stored: read.stored, clearLast: true },
      now: at(0),
    })
    await finish('m', 'a', 0, 'failed', undefined, sent!.stored)
    expect(await statuses('a')).toEqual(['failed'])
    expect((await db.notificationChannels.list(ACME))[0]?.lastStatus).toBeNull()
  })

  it('leaves out a switched-off channel, keeping its place in the alert', async () => {
    for (const id of ['a', 'b']) await add(id)
    await save([['a'], ['b']])
    await db.notificationChannels.update(ACME, 'a', { enabled: false, now: at(0) })
    await store('m')
    expect(taken(await claim(0))).toEqual(['b'])
    expect(await steps('run.failed')).toEqual([['a'], ['b']])
    await db.notificationChannels.update(ACME, 'b', { enabled: false, now: at(0) })
    expect(await store('m2')).toBe(false)
  })

  it('carries on with the backup when a channel is deleted while its message waits', async () => {
    for (const id of ['a', 'b']) await add(id)
    await save([['a'], ['b']])
    await store('m')
    await db.notificationChannels.delete(ACME, 'a')
    expect(await claim(0)).toMatchObject([{ channelId: 'b', settled: false }])
  })

  it('finds each expiring key and token once per warning, only where that alert is sent', async () => {
    const s = h.schema
    const key = (id: string, expiresAt: string, over = {}) => ({
      id,
      organizationId: ACME,
      level: 'workspace',
      createdBy: 'u-ama',
      name: id,
      keyHash: id,
      keyPrefix: 'ask_',
      scopes: '[]',
      permissions: '{}',
      source: 'key',
      expiresAt,
      createdAt: at(-60),
      ...over,
    })
    const day = 24 * 60
    await h.db
      .insert(s.apiKeys)
      .values([
        key('soon', at(5 * day)),
        key('tomorrow', at(day / 2), { level: 'organization' }),
        key('later', at(30 * day)),
        key('gone', at(-1)),
        key('revoked', at(day), { revokedAt: at(-1) }),
        key('theirs', at(day), { organizationId: GLOBEX }),
      ])
    await h.db.insert(s.apiKeyWorkspaces).values({ keyId: 'soon', workspaceId: 'ws-sales' })
    await h.db.insert(s.connections).values({
      id: 'cf',
      organizationId: ACME,
      provider: 'cloudflare',
      name: 'Production',
      credentials: '{}',
      createdBy: 'u-ama',
      tokenStatus: 'active',
      tokenExpiresAt: at(5 * day),
      createdAt: at(-60),
      updatedAt: at(-60),
    })
    const check = (alert: string, minute = 0) => ({
      alert,
      now: at(minute),
      warnBefore: at(minute + 7 * day),
      lastWarnBefore: at(minute + day),
      limit: 100,
    })
    expect(await db.alerts.expiringKeys(check('api_key.expiring'))).toEqual([])

    await add('a')
    await save([['a']], 'api_key.expiring')
    await save([['a']], 'connection.token_expiring')
    const keys = await db.alerts.expiringKeys(check('api_key.expiring'))
    expect(keys.map((k) => [k.name, k.lastWarning]).sort()).toEqual([
      ['soon', false],
      ['tomorrow', true],
    ])
    const soon = keys.find((k) => k.name === 'soon')!
    expect(soon).toMatchObject({
      organizationId: ACME,
      groupKey: `api_key.expiring:soon:${at(5 * day)}:7d`,
      expiresAt: at(5 * day),
      place: { organizationSlug: 'acme', projectSlug: 'project-101', workspaceName: 'Sales' },
    })
    await store('m', { kind: 'api_key.expiring', groupKey: soon.groupKey })
    const again = await db.alerts.expiringKeys(check('api_key.expiring'))
    expect(again.map((k) => k.name)).toEqual(['tomorrow'])
    const lastDay = await db.alerts.expiringKeys(check('api_key.expiring', 4.5 * day))
    expect(lastDay.map((k) => [k.name, k.lastWarning])).toEqual([['soon', true]])

    expect(await db.alerts.expiringConnections(check('connection.token_expiring'))).toMatchObject([
      {
        name: 'Production',
        lastWarning: false,
        place: { organizationName: 'Acme', projectSlug: null, workspaceSlug: null },
      },
    ])
  })

  it('answers which audit rows a switched-on channel takes, and where they happened', async () => {
    const audited = (id: string, over = {}) => ({
      id,
      organizationId: ACME,
      projectId: 'p-101',
      workspaceId: 'ws-sales',
      level: 'workspace' as const,
      kind: 'key' as const,
      event: 'api_key.create',
      actorType: 'user' as const,
      actorId: 'u-ama',
      actorName: 'Ama',
      actorEmail: 'ama@acme.test',
      action: 'created the access key',
      target: id,
      detail: '',
      meta: '{}',
      ip: null,
      createdAt: at(0),
      ...over,
    })
    // More than fit in one statement, over two groups and two organizations.
    const rows = (round: string) => [
      ...Array.from({ length: 12 }, (_, n) => audited(`${round}-${n}`)),
      audited(`${round}-gone`, { projectId: 'p-gone', workspaceId: 'ws-gone' }),
      audited(`${round}-lock`, { kind: 'lock' }),
      audited(`${round}-globex`, { organizationId: GLOBEX }),
    ]
    const alerts = { alertPrefix: 'audit.' }
    const { insertAuditEvents } = db
    const insert = insertAuditEvents.bind(db)
    expect(await insert(rows('none'), alerts)).toEqual([])
    await add('ops')
    await save([['ops']], 'audit.key')
    expect(await insert(rows('unasked'))).toEqual([])
    const told = await insert(rows('told'), alerts)
    expect(told.map((row) => row.id)).toEqual(
      rows('told')
        .slice(0, 13)
        .map((row) => row.id),
    )
    expect(told[0]).toMatchObject({
      organizationId: ACME,
      organizationSlug: 'acme',
      kind: 'key',
      projectName: 'Project 101',
      workspaceName: 'Sales',
    })
    expect(told[12]).toMatchObject({ projectName: null, workspaceName: null })
    await db.notificationChannels.update(ACME, 'ops', { enabled: false, now: at(0) })
    expect(await insert(rows('off'), alerts)).toEqual([])
  })

  it('answers a sign-in only for the organizations that chose sign-ins', async () => {
    await add('ops')
    await save([['ops']], 'audit.auth')
    const signIn = (idPrefix: string, userId: string) =>
      db.insertPersonAuditEvents(
        {
          idPrefix,
          userId,
          event: 'signin',
          action: 'signed in to',
          detail: '',
          ip: null,
          createdAt: at(0),
        },
        { alertPrefix: 'audit.' },
      )
    const everyone = await h.db.select().from(h.schema.member)
    const inBoth = everyone.find(
      (m: { userId: string; organizationId: string }) =>
        m.organizationId === GLOBEX &&
        everyone.some(
          (o: { userId: string; organizationId: string }) =>
            o.userId === m.userId && o.organizationId === ACME,
        ),
    )
    expect(inBoth).toBeDefined()
    expect(await signIn('s1', inBoth.userId)).toMatchObject([
      { id: `s1_${ACME}`, organizationId: ACME, target: 'Acme', kind: 'auth' },
    ])
  })

  it('purges old messages with their deliveries', async () => {
    await add('a')
    await save([['a']])
    await store('old', { now: at(-100) })
    await store('new')
    expect(await db.alerts.purge(at(-50))).toBe(1)
    expect((await db.alerts.messages(ACME, 'a', 10)).map((m) => m.messageId)).toEqual(['new'])
    expect(await h.count('notification_deliveries')).toBe(1)
  })
})
