import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { DrizzleDatabaseAdapter } from '../adapters/index.js'
import type { TokenCrypto } from '../crypto.js'
import type { VersionSave } from '../types.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const NOW = '2026-12-28T10:00:00.000Z'
const LATER = '2026-12-28T10:05:00.000Z'
const EXPIRES = '2026-12-28T10:10:00.000Z'
const DEAD = '2026-12-28T09:58:00.000Z'
const LIMITS = { maxFiles: 50, maxTotalBytes: 100_000 }
const crypto: TokenCrypto = {
  encrypt: async (plain) => `sealed:${btoa(plain)}`,
  decrypt: async (sealed) => atob(sealed.slice('sealed:'.length)),
  digest: async (input) => input,
}
const NO_FOLLOWS = { uses: { slugs: [], nodeItemIds: [] }, calls: [] }

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('the Assistant on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }
  const ama = { organizationId: 'org-acme', userId: 'u-ama' }
  const ben = { organizationId: 'org-acme', userId: 'u-ben' }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const begin = (id: string, chatId: string, extra: object = {}, person = ama) =>
    h.adapter.assistantChats.begin(person, {
      id,
      chatId,
      text: `message ${id}`,
      place: '{}',
      workflowId: null,
      now: NOW,
      deadBefore: DEAD,
      atOnce: 3,
      ...extra,
    })
  const chat = (id: string, person = ama, now = NOW) =>
    h.adapter.assistantChats.get(person, id, now)
  const started = () => begin('t1', 'c1', { newChat: { title: 'First' } })
  const settings = () =>
    new DrizzleDatabaseAdapter(h.db, h.schema, { tokenCrypto: crypto }).assistantSettings
  const model = (extra: object = {}) => ({
    provider: 'anthropic',
    model: 'm-1',
    address: null,
    key: 'made-up-key',
    setBy: 'u-ama',
    now: NOW,
    revision: 'r1',
    opened: null,
    ...extra,
  })
  const draft = async (workflowId = 'wf-sync') => ({
    version: await h.adapter.getLatestVersion(workflowId),
    current: (await h.adapter.getWorkflowById(workflowId))!.currentVersionId,
    files: (await h.adapter.listWorkflowFiles(workflowId)).map(({ path, source }) => [
      path,
      source,
    ]),
  })
  const save = async (ir: string, extra: Partial<VersionSave> = {}, workflowId = 'wf-sync') =>
    h.adapter.saveVersion({
      workflowId,
      write: {
        as: 'over',
        latest: (await h.adapter.getLatestVersion(workflowId))!,
        ir,
        createdBy: 'u-ama',
      },
      ...extra,
    })
  const write = (path: string, source: string, extra: object = {}) =>
    h.adapter.writeWorkflowFile({
      file: {
        id: `f:${path}`,
        workflowId: 'wf-sync',
        path,
        source,
        hash: `hash-of-${source}`,
        size: source.length,
      },
      mode: 'put',
      limits: LIMITS,
      ...extra,
    })
  const change = async (chatId = 'c1') =>
    (await chat(chatId))!.turns.flatMap((turn) => turn.changes)
  const swap = async (id: string, claim: string, person = ama) => {
    const read = await h.adapter.assistantUndo.read(person, id)
    return read && h.adapter.assistantUndo.swap(person, id, read, NO_FOLLOWS, claim, LATER)
  }

  describe('conversations', () => {
    it('are read, listed, stopped and deleted by the person who holds them only', async () => {
      expect(await started()).toBe('begun')
      expect((await h.adapter.assistantChats.list(ben, {})).data).toEqual([])
      expect(await chat('c1', ben)).toBeNull()
      expect(await chat('c1', { organizationId: 'org-globex', userId: 'u-ama' })).toBeNull()
      expect(await h.adapter.assistantChats.stop(ben, 'c1', NOW)).toBe(false)
      expect(await h.adapter.assistantChats.delete(ben, 'c1')).toBe(false)
      expect(await begin('t2', 'c1', {}, ben)).toBe('missing')
      expect((await h.adapter.assistantChats.list(ama, {})).data).toMatchObject([
        { id: 'c1', title: 'First' },
      ])
      expect(await h.adapter.assistantChats.delete(ama, 'c1')).toBe(true)
      expect(await chat('c1')).toBeNull()
    })

    it('answer one message at a time, and give up on one whose work died', async () => {
      await started()
      expect(await begin('t2', 'c1')).toBe('busy')
      expect(await begin('t2', 'c1', { now: LATER, deadBefore: '2026-12-28T10:03:00.000Z' })).toBe(
        'begun',
      )
      expect((await chat('c1'))!.turns).toMatchObject([
        { id: 't1', status: 'failed', reason: 'closed', createdAt: NOW },
        { id: 't2', status: 'running', reason: null },
      ])
    })

    const round = { content: '{"a":1}', nativeFor: null, native: null, shown: '{"s":1}' }
    const stored = async (person = ama) =>
      (await h.adapter.assistantChats.rounds(person, 'c1', 4_000_000)).map(({ turnId, seq }) => [
        turnId,
        seq,
      ])

    it('keep what a stopped message had done, until the conversation goes on without it', async () => {
      await started()
      expect(await h.adapter.assistantChats.addRound('t1', 0, round, NOW)).toBe(true)
      expect(await h.adapter.assistantChats.stop(ama, 'c1', NOW)).toBe(true)
      expect(await h.adapter.assistantChats.heard('t1', NOW, null)).toBe('stopped')
      expect(await h.adapter.assistantChats.addRound('t1', 1, round, NOW)).toBe(false)
      await h.adapter.assistantChats.end('t1', 'done', null, NOW, { ...round, seq: 2 })
      await begin('t2', 'c1')
      expect(await h.adapter.assistantChats.addRound('t1', 3, round, NOW)).toBe(false)
      await h.adapter.assistantChats.end('t1', 'done', null, NOW, { ...round, seq: 4 })
      expect(await stored()).toEqual([
        ['t1', 0],
        ['t1', 1],
        ['t1', 2],
      ])
      expect(await stored(ben)).toEqual([])
      expect((await chat('c1'))!.turns).toMatchObject([
        { status: 'stopped', shown: ['{"s":1}', '{"s":1}', '{"s":1}'] },
        { status: 'running', shown: [] },
      ])
    })

    it('stay readable when what they were sent with holds half an emoji', async () => {
      const place = JSON.stringify({
        project: { id: 'x', name: '"workspace":{"id":"nope"}' },
        workspace: { id: 'ws-1', name: 'Default' },
        since: ['cut here \uD83D'],
      })
      await begin('t1', 'c1', { newChat: { title: 'First' }, place })
      expect((await chat('c1'))?.turns.map((turn) => turn.id)).toEqual(['t1'])
    })

    it('are read however long they are', async () => {
      await started()
      const long = { ...round, content: JSON.stringify('x'.repeat(300_000)) }
      for (let seq = 0; seq < 10; seq++) {
        await h.adapter.assistantChats.addRound('t1', seq, long, NOW)
      }
      expect((await chat('c1'))!.turns[0]!.shown).toHaveLength(10)
      expect(await stored()).toHaveLength(10)
    })

    it('come back without their oldest long rounds, which moves in steps', async () => {
      await started()
      const long = { ...round, content: JSON.stringify('x'.repeat(9_998)), native: '[]' }
      const kept = async (count: number) => {
        await h.adapter.assistantChats.addRound('t1', count, long, NOW)
        const rounds = await h.adapter.assistantChats.rounds(ama, 'c1', 40_000)
        expect(rounds).toHaveLength(count + 1)
        return rounds.map((r) => (r.content !== null ? 1 : 0)).join('')
      }
      await h.adapter.assistantChats.addRound('t1', 0, round, NOW)
      const seen = []
      for (let count = 1; count <= 7; count++) seen.push(await kept(count))
      expect(seen.slice(2)).toEqual(['1111', '10011', '100111', '1000011', '10000111'])
    })

    it('always hold the newest long part, or an answer that goes on starts over', async () => {
      await started()
      const long = { ...round, content: 'x'.repeat(50_000) }
      await h.adapter.assistantChats.addRound('t1', 0, long, NOW)
      await h.adapter.assistantChats.addRound('t1', 1, long, NOW)
      await h.adapter.assistantChats.addRound('t1', 2, round, NOW)
      const rounds = await h.adapter.assistantChats.rounds(ama, 'c1', 40_000)
      expect(rounds.map((r) => r.content?.length ?? null)).toEqual([null, 50_000, 7])
    })

    it('answer at most so many of a person’s messages at once, in all their chats', async () => {
      const start = (n: number, person = ama) =>
        begin(`t${n}`, `c${n}`, { newChat: { title: `${n}` } }, person)
      await start(9)
      await h.adapter.assistantChats.end('t9', 'done', null, NOW)
      expect([await start(1), await start(2), await start(3)]).toEqual(['begun', 'begun', 'begun'])
      expect(await start(4)).toBe('many')
      expect(await chat('c4')).toBeNull()
      expect(await begin('t10', 'c9')).toBe('many')
      expect(await start(5, ben)).toBe('begun')
      await h.adapter.assistantChats.end('t1', 'done', null, NOW)
      expect(await start(4)).toBe('begun')
    })

    it.each([
      ['the Assistant was turned off', 'off', () => settings().setOff('org-acme', true)],
      ['its model was removed', 'no-model', () => settings().removeModel('org-acme', 'r1')],
      [
        'its model was replaced',
        'no-model',
        () => settings().saveModel('org-acme', model({ opened: 'r1', revision: 'r2' })),
      ],
      [
        'its person left the organization',
        'closed',
        () => h.db.delete(h.schema.member).where(eq(h.schema.member.userId, 'u-ama')),
      ],
    ])('may not go on once %s', async (_why, standing, happens) => {
      await settings().saveModel('org-acme', model())
      await started()
      const heard = () => h.adapter.assistantChats.heard('t1', NOW, 'r1')
      expect(await heard()).toBe('running')
      await happens()
      expect(await heard()).toBe(standing)
    })

    it('answers from the instance’s model until the organization has its own', async () => {
      await started()
      expect(await h.adapter.assistantChats.heard('t1', NOW, null)).toBe('running')
      await settings().saveModel('org-acme', model())
      expect(await h.adapter.assistantChats.heard('t1', NOW, null)).toBe('no-model')
    })

    it('do not name a workflow their person can no longer open', async () => {
      await begin('t1', 'c1', { newChat: { title: 'First' }, workflowId: 'wf-sync' }, ben)
      await h.db.delete(h.schema.member).where(eq(h.schema.member.userId, 'u-ben'))
      expect((await h.adapter.assistantChats.list(ben, {})).data).toMatchObject([
        { workflowName: null, projectSlug: null, workspaceSlug: null },
      ])
      expect((await chat('c1', ben))!.chat.workflowName).toBeNull()
    })

    it('are listed a page at a time, each once', async () => {
      for (const id of ['c1', 'c2', 'c3']) await begin(`t-${id}`, id, { newChat: { title: id } })
      const first = await h.adapter.assistantChats.list(ama, { limit: 2 })
      const rest = await h.adapter.assistantChats.list(ama, { limit: 2, cursor: first.nextCursor })
      expect([...first.data, ...rest.data].map((row) => row.id)).toEqual(['c3', 'c2', 'c1'])
      expect(rest.nextCursor).toBeNull()
    })
  })

  describe('undo', () => {
    it('puts the graph and the files back exactly, and redoes them', async () => {
      await write('a.ts', 'one')
      const before = await draft()
      await started()
      await save('{"n":1}', { keptFor: 't1' })
      await write('a.ts', 'two', { keptFor: 't1' })
      await write('b.ts', 'new', { keptFor: 't1' })
      await h.adapter.deleteWorkflowFile({ workflowId: 'wf-sync', path: 'a.ts', keptFor: 't1' })
      const after = await draft()
      const [kept] = await change()
      expect(kept).toMatchObject({ workflowId: 'wf-sync', state: 'kept', current: true })

      expect(await swap(kept!.id, 'p1')).toBe(true)
      expect(await draft()).toEqual(before)
      expect(await change()).toMatchObject([{ state: 'undone', current: true }])

      expect(await swap(kept!.id, 'p2')).toBe(true)
      expect(await draft()).toEqual(after)
      expect(await change()).toMatchObject([{ state: 'kept', current: true }])
    })

    it('takes away the version a message started, and brings it back', async () => {
      await h.db
        .update(h.schema.workflows)
        .set({ currentVersionId: 'v-enrich-2' })
        .where(eq(h.schema.workflows.id, 'wf-enrich'))
      const before = await draft('wf-enrich')
      await started()
      await h.adapter.saveVersion({
        workflowId: 'wf-enrich',
        write: { as: 'new', id: 'v-new', ir: '{"n":9}', createdBy: 'u-ama' },
        keptFor: 't1',
      })
      const after = await draft('wf-enrich')
      const [kept] = await change()
      expect(await swap(kept!.id, 'p1')).toBe(true)
      expect(await draft('wf-enrich')).toEqual(before)
      expect(await swap(kept!.id, 'p2')).toBe(true)
      expect(await draft('wf-enrich')).toEqual(after)
    })

    it('changes nothing after someone else’s save, for another person, or for a second press', async () => {
      await started()
      await save('{"n":1}', { keptFor: 't1' })
      const [kept] = await change()
      expect(await swap(kept!.id, 'p1', ben)).toBeNull()

      const read = (await h.adapter.assistantUndo.read(ama, kept!.id))!
      const presses = await Promise.all(
        ['p1', 'p2'].map((claim) =>
          h.adapter.assistantUndo.swap(ama, kept!.id, read, NO_FOLLOWS, claim, LATER),
        ),
      )
      expect(presses.filter(Boolean)).toHaveLength(1)
      expect((await draft()).version!.ir).toBe('{}')

      await write('c.ts', 'theirs')
      expect((await change())[0]).toMatchObject({ state: 'undone', current: false })
      expect(await swap(kept!.id, 'p3')).toBe(false)
      expect((await draft()).files).toEqual([['c.ts', 'theirs']])
    })

    it('is refused once the draft went out', async () => {
      await started()
      await save('{"n":1}', { keptFor: 't1' })
      const [kept] = await change()
      await h.db
        .update(h.schema.deployments)
        .set({ status: 'success' })
        .where(eq(h.schema.deployments.id, 'd-3'))
      expect(await change()).toMatchObject([{ state: 'kept', current: false }])
      expect(await swap(kept!.id, 'p1')).toBe(false)
      expect((await draft()).version!.ir).toBe('{"n":1}')
    })

    it('is refused once the draft was locked, or when the message made two versions', async () => {
      await started()
      await save('{"n":1}', { keptFor: 't1' })
      const [kept] = await change()
      const { id } = (await draft()).version!
      await h.adapter.setVersionLocked(id, 'wf-sync', true)
      expect(await change()).toMatchObject([{ state: 'kept', current: false }])
      expect(await swap(kept!.id, 'p1')).toBe(false)
      await h.adapter.setVersionLocked(id, 'wf-sync', false)
      expect(await change()).toMatchObject([{ current: true }])
      for (const next of ['v-one', 'v-two']) {
        await h.adapter.saveVersion({
          workflowId: 'wf-sync',
          write: { as: 'new', id: next, ir: '{"n":2}', createdBy: 'u-ama' },
          keptFor: 't1',
        })
      }
      expect(await change()).toMatchObject([{ state: 'kept', current: false }])
      expect(await swap(kept!.id, 'p1')).toBe(false)
      expect((await draft()).version!.id).toBe('v-two')
    })

    it('writes nothing more for a message that was stopped', async () => {
      await started()
      await h.adapter.assistantChats.stop(ama, 'c1', NOW)
      const before = await draft()
      await expect(save('{"n":1}', { keptFor: 't1' })).rejects.toThrow()
      await expect(write('a.ts', 'one', { keptFor: 't1' })).rejects.toThrow()
      expect(await draft()).toEqual(before)
    })

    it('is not offered when someone else saved between two changes of the message', async () => {
      await started()
      await save('{"n":1}', { keptFor: 't1' })
      await write('c.ts', 'theirs')
      await write('d.ts', 'mine', { keptFor: 't1' })
      expect(await change()).toMatchObject([{ state: 'mixed' }])
      expect(await swap((await change())[0]!.id, 'p1')).toBe(false)
    })

    it('keeps nothing for a refused write, and only the newest message’s copy', async () => {
      await started()
      await save('{"n":1}', {
        keptFor: 't1',
        write: {
          as: 'over',
          latest: { ...(await h.adapter.getLatestVersion('wf-sync'))!, ir: 'other' },
          ir: '{"n":1}',
          createdBy: 'u-ama',
        },
      })
      expect(await change()).toEqual([])
      await save('{"n":1}', { keptFor: 't1' })
      await h.adapter.assistantChats.end('t1', 'done', null, NOW)
      await begin('t2', 'c1')
      await save('{"n":2}', { keptFor: 't2' })
      expect(await change()).toMatchObject([{ turnId: 't2', state: 'kept' }])
    })
  })

  describe('actions that wait for a yes', () => {
    const propose = (id = 'a1') =>
      h.adapter.assistantActions.propose({
        id,
        turnId: 't1',
        kind: 'deploy',
        targetId: 'wf-sync',
        input: '{"account":"x"}',
        facts: '{"name":"CRM sync"}',
        now: NOW,
        expiresAt: EXPIRES,
      })
    const press = (person = ama, now = LATER, id = 'a1') =>
      h.adapter.assistantActions.press(person, id, now)

    it('are carried out once, by the person they were shown to', async () => {
      await started()
      expect(await propose()).toBe(true)
      expect(await press(ben)).toBeNull()
      const presses = await Promise.all([press(), press()])
      expect(presses.filter(Boolean)).toEqual([
        {
          kind: 'deploy',
          projectId: 'p-101',
          input: '{"account":"x"}',
        },
      ])
      await h.adapter.assistantActions.settle('a1', 'done', '{}')
      expect(await press()).toBeNull()
      expect((await chat('c1'))!.turns[0]!.actions).toMatchObject([
        { id: 'a1', status: 'done', stale: false },
      ])
    })

    it.each([
      ['its time is up', async () => {}, EXPIRES],
      ['the workflow was saved since', async () => void (await save('{"n":3}')), LATER],
      ['a file changed since', async () => void (await write('x.ts', 'x')), LATER],
      [
        'its variables changed since',
        async () => void (await h.adapter.updateWorkflow('wf-sync', { envVars: '[]' })),
        LATER,
      ],
    ])('are refused when %s', async (_why, happens, at) => {
      await started()
      await propose()
      await happens()
      expect(await press(ama, at)).toBeNull()
      expect(await h.adapter.assistantActions.get(ama, 'a1', at)).toMatchObject({
        status: 'waiting',
        stale: true,
      })
    })

    it.each([
      [
        'the conversation went on',
        async () => {
          await h.adapter.assistantChats.end('t1', 'done', null, NOW)
          await begin('t2', 'c1')
        },
      ],
      [
        'the Assistant was turned off',
        async () => h.adapter.assistantSettings.setOff('org-acme', true),
      ],
    ])('are refused once %s', async (_why, happens) => {
      await started()
      await propose()
      await happens()
      expect(await press()).toBeNull()
    })

    it('are refused once cancelled, or asked again', async () => {
      await started()
      await propose()
      await propose('a2')
      expect(await press()).toBeNull()
      expect(await h.adapter.assistantActions.cancel(ama, 'a2', NOW)).toBe(true)
      expect(await press(ama, LATER, 'a2')).toBeNull()
    })
  })

  describe('an organization’s model', () => {
    it('never shows its key, and refuses an edit of an older one', async () => {
      expect(await settings().get('org-acme')).toEqual({ off: false, model: null })
      expect(await settings().saveModel('org-acme', model())).toBe(true)
      expect(await settings().saveModel('org-acme', model({ revision: 'r2' }))).toBe(false)
      const { key: _key, ...rest } = model({ model: 'm-2', revision: 'r3', opened: 'r1' })
      expect(await settings().saveModel('org-acme', rest)).toBe(true)
      const shown = await settings().get('org-acme')
      expect(shown.model).toMatchObject({
        model: 'm-2',
        hasKey: true,
        revision: 'r3',
        keySetAt: NOW,
      })
      expect(JSON.stringify(shown)).not.toContain('made-up-key')
      const rows = await h.db
        .select({ key: h.schema.assistantSettings.key })
        .from(h.schema.assistantSettings)
        .where(eq(h.schema.assistantSettings.organizationId, 'org-acme'))
      expect(rows[0].key).not.toContain('made-up-key')
      expect(await settings().forUse('org-acme')).toMatchObject({
        off: false,
        model: { key: 'made-up-key', readable: true },
      })
      expect(await settings().forUse('org-globex')).toEqual({ off: false, model: null })
    })

    it('keeps the model while it is off, and forgets it when it is removed', async () => {
      await settings().setOff('org-acme', true)
      expect(await settings().saveModel('org-acme', model())).toBe(true)
      expect(await settings().forUse('org-acme')).toMatchObject({
        off: true,
        model: { key: 'made-up-key' },
      })
      expect(await settings().removeModel('org-acme', 'older')).toBe(false)
      expect(await settings().removeModel('org-acme', 'r1')).toBe(true)
      expect(await settings().forUse('org-acme')).toEqual({ off: true, model: null })
    })
  })
})
