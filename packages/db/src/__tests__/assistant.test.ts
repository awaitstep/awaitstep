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
/** What a round that used tools holds, this long. */
const work = (length: number) => {
  const of = (text: string) => JSON.stringify({ parts: [], answers: [{ text }] })
  return of('x'.repeat(length - of('').length))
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
    name: 'Anthropic',
    models: ['m-1'],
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

  const round = { content: '{"a":1}', nativeFor: null, native: null, shown: '{"s":1}' }

  describe('conversations', () => {
    it('are read, stopped and gone on with by the person who holds them only', async () => {
      expect(await started()).toBe('begun')
      expect(await chat('c1', ben)).toBeNull()
      expect(await chat('c1', { organizationId: 'org-globex', userId: 'u-ama' })).toBeNull()
      expect(await h.adapter.assistantChats.stop(ben, 'c1', NOW)).toBe(false)
      expect(await begin('t2', 'c1', {}, ben)).toBe('missing')
      await h.adapter.assistantChats.addRound('t1', 0, { ...round, shown: '{"steps":[]}' }, NOW)
      expect(await h.adapter.assistantChats.roundsOf(ben, 't1')).toEqual([])
      expect(await h.adapter.assistantChats.roundsOf(ama, 't1')).toEqual(['{"steps":[]}'])
      expect(await chat('c1')).not.toBeNull()
    })

    it('give way to a new one once that has its message, for their person only', async () => {
      await started()
      const replacing = { newChat: { title: 'Next', replaces: 'c1' } }
      expect(await begin('t2', 'c2', replacing, ben)).toBe('begun')
      expect(await begin('t3', 'c3', { ...replacing, atOnce: 1 })).toBe('many')
      expect(await chat('c1')).not.toBeNull()
      expect(await begin('t3', 'c3', replacing)).toBe('begun')
      expect(await chat('c1')).toBeNull()
    })

    it('let go of their work once idle, never of what was said, and go when no page opens them', async () => {
      const work = {
        ...round,
        content: JSON.stringify({ parts: [], answers: [{ text: 'x'.repeat(5_000) }] }),
        nativeFor: 'm',
        native: '[]',
      }
      const said = { ...round, content: JSON.stringify({ parts: ['y'.repeat(5_000)] }), seq: 1 }
      const talk = async (n: number, now: string, workflowId: string | null) => {
        await begin(`t${n}`, `c${n}`, { newChat: { title: 'x' }, now, workflowId })
        await h.adapter.assistantChats.addRound(`t${n}`, 0, work, now)
        await h.adapter.assistantChats.end(`t${n}`, 'done', null, now, said)
      }
      await talk(1, '2026-12-01T10:00:00.000Z', 'wf-sync')
      await talk(2, '2026-12-01T10:00:00.000Z', null)
      await talk(3, NOW, 'wf-sync')
      const trim = () => h.adapter.assistantChats.trim('2026-12-20T00:00:00.000Z', 10)
      const held = async (chatId: string) =>
        (await h.adapter.assistantChats.rounds(ama, chatId, 400_000)).map((r) => [
          r.content?.length ?? null,
          r.native,
        ])
      expect(await trim()).toBeGreaterThan(0)
      expect(await held('c1')).toEqual([
        [0, null],
        [said.content.length, null],
      ])
      expect(await chat('c2')).toBeNull()
      expect(await held('c3')).toEqual([
        [work.content.length, '[]'],
        [said.content.length, null],
      ])
      expect(await trim()).toBe(0)
      expect((await chat('c1'))!.turns[0]!.shown).toHaveLength(2)
    })

    it('add up the tokens of their answers, also of one that is not kept', async () => {
      const used = (input: number, output: number, cached: number | null = null) => ({
        connection: { id: 'm1', name: 'Anthropic', provider: 'anthropic' },
        model: 'm-1',
        tokens: { input, cached, cacheWrites: null, output },
      })
      const tokens = async () => (await chat('c1'))!.chat.tokens
      const usage = h.adapter.assistantUsage
      await begin('t1', 'c1', { newChat: { title: 'First' }, workflowId: 'wf-sync' })
      expect(await tokens()).toEqual({ input: null, cached: null, output: null })
      await h.adapter.assistantChats.addRound('t1', 0, { ...round, used: used(100, 5, 80) }, NOW)
      await h.adapter.assistantChats.stop(ama, 'c1', NOW)
      await h.adapter.assistantChats.end('t1', 'done', null, NOW, {
        ...round,
        seq: 1,
        used: used(50, 7),
      })
      expect(await tokens()).toEqual({ input: 150, cached: 80, output: 12 })
      expect(await usage.byModel('org-acme', '2026-12-01', 10)).toEqual([
        {
          connectionId: 'm1',
          name: 'Anthropic',
          provider: 'anthropic',
          model: 'm-1',
          removed: true,
          input: 150,
          cached: 80,
          output: 12,
        },
      ])
      expect(await usage.byWorkflow('org-acme', '2026-12-01', 10)).toMatchObject([
        { workflowId: 'wf-sync', input: 150, output: 12 },
      ])
      expect(await usage.byWorkflow('org-globex', '2026-12-01', 10)).toEqual([])
      expect(await usage.byWorkflow('org-acme', '2026-12-29', 10)).toEqual([])
      expect(await usage.purge('2026-12-29')).toBe(1)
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

    const stored = async (person = ama) =>
      (await h.adapter.assistantChats.rounds(person, 'c1', 4_000_000)).map(({ turnId, seq }) => [
        turnId,
        seq,
      ])

    it('keep what a stopped message had done, until the conversation goes on without it', async () => {
      await started()
      expect(await h.adapter.assistantChats.addRound('t1', 0, round, NOW)).toBe(true)
      expect(await h.adapter.assistantChats.stop(ama, 'c1', NOW)).toBe(true)
      expect(await h.adapter.assistantChats.heard('t1', NOW, null, null)).toBe('stopped')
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
      const long = { ...round, content: work(10_000), native: '[]' }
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

    it('never leave out what was said, however long', async () => {
      await started()
      const said = { ...round, content: JSON.stringify({ parts: ['x'.repeat(50_000)] }) }
      const looked = { ...round, content: work(50_000) }
      for (const [seq, of] of [looked, said, looked].entries()) {
        await h.adapter.assistantChats.addRound('t1', seq, of, NOW)
      }
      const rounds = await h.adapter.assistantChats.rounds(ama, 'c1', 40_000)
      expect(rounds.map(({ content }) => content !== null)).toEqual([false, true, true])
    })

    it('give up what was left out, and nothing of another chat', async () => {
      await started()
      const long = { ...round, content: work(50_000), native: '[]' }
      for (const seq of [0, 1]) await h.adapter.assistantChats.addRound('t1', seq, long, NOW)
      const rounds = async () =>
        (await h.adapter.assistantChats.rounds(ama, 'c1', 40_000)).map(
          (r) => r.content?.length ?? null,
        )
      expect(await rounds()).toEqual([null, 50_000])
      await h.adapter.assistantChats.letGo('c2', [{ turnId: 't1', seq: 0 }])
      expect(await rounds()).toEqual([null, 50_000])
      await h.adapter.assistantChats.letGo('c1', [{ turnId: 't1', seq: 0 }])
      expect(await rounds()).toEqual([0, 50_000])
      expect((await chat('c1'))!.turns[0]!.shown).toHaveLength(2)
    })

    it('always hold the newest long part, or an answer that goes on starts over', async () => {
      await started()
      const long = { ...round, content: work(50_000) }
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
      ['its model was removed', 'no-model', () => settings().removeModel('org-acme', 'm1', 'r1')],
      [
        'its model was replaced',
        'no-model',
        () => settings().editModel('org-acme', 'm1', model({ opened: 'r1', revision: 'r2' })),
      ],
      [
        'its provider was turned off',
        'provider-off',
        () => settings().setModelOff('org-acme', 'm1', true),
      ],
      [
        'its person left the organization',
        'closed',
        () => h.db.delete(h.schema.member).where(eq(h.schema.member.userId, 'u-ama')),
      ],
    ])('may not go on once %s', async (_why, standing, happens) => {
      await settings().addModel('org-acme', 'm1', model())
      await started()
      const heard = () => h.adapter.assistantChats.heard('t1', NOW, 'r1', null)
      expect(await heard()).toBe('running')
      await happens()
      expect(await heard()).toBe(standing)
    })

    it('answers from the instance’s model until the organization has its own', async () => {
      await started()
      expect(await h.adapter.assistantChats.heard('t1', NOW, null, null)).toBe('running')
      await settings().addModel('org-acme', 'm1', model())
      expect(await h.adapter.assistantChats.heard('t1', NOW, null, null)).toBe('no-model')
    })

    it('do not name a workflow their person can no longer open', async () => {
      await begin('t1', 'c1', { newChat: { title: 'First' }, workflowId: 'wf-sync' }, ben)
      const recent = () => h.adapter.assistantChats.recent(ben, { limit: 4 })
      expect(await recent()).toMatchObject([{ id: 'wf-sync', chatId: 'c1' }])
      expect(await h.adapter.assistantChats.values(ben, 'wf-sync')).not.toBeNull()
      await h.db.delete(h.schema.member).where(eq(h.schema.member.userId, 'u-ben'))
      expect((await chat('c1', ben))!.chat.workflowName).toBeNull()
      expect(await recent()).toEqual([])
      expect(await h.adapter.assistantChats.values(ben, 'wf-sync')).toBeNull()
    })

    it('are offered by workflow, the newest of each, for their person and project', async () => {
      const talk = (n: number, workflowId: string, now: string, person = ama) =>
        begin(`t${n}`, `c${n}`, { newChat: { title: 'x' }, workflowId, now, atOnce: 9 }, person)
      await talk(1, 'wf-sync', NOW)
      await talk(2, 'wf-enrich', NOW)
      await talk(3, 'wf-sync', LATER)
      await talk(4, 'wf-sync', LATER, ben)
      const recent = async (project?: string) =>
        (await h.adapter.assistantChats.recent(ama, { project, limit: 4 })).map((r) => r.chatId)
      expect(await recent()).toEqual(['c3', 'c2'])
      expect(await recent('no-such-project')).toEqual([])
      expect(await h.adapter.assistantChats.latestAbout(ama, 'wf-sync')).toEqual({
        off: false,
        chatId: 'c3',
        waiting: false,
      })
    })

    it('tell which variables hold something, never what', async () => {
      const envVars = JSON.stringify([
        { name: 'SECRET_TOKEN', value: 'made-up-value', isSecret: true },
        { name: 'EMPTY', value: '', isSecret: false },
      ])
      await h.adapter.updateWorkflow('wf-sync', { envVars })
      const values = await h.adapter.assistantChats.values(ama, 'wf-sync')
      expect(values).toMatchObject({ names: ['SECRET_TOKEN'], canEdit: true })
      expect(JSON.stringify(values)).not.toContain('made-up-value')
    })
  })

  describe('workflows of one name', () => {
    it('are found whatever the case, in every project the person can open', async () => {
      const name = (await h.adapter.getWorkflowById('wf-sync'))!.name
      await h.adapter.updateWorkflow('wf-enrich', { name: ` ${name.toUpperCase()} ` })
      const ids = async (person: typeof ama) =>
        (await h.adapter.assistantChats.namesakes(person, 'wf-sync')).map(({ id }) => id).sort()
      expect(await ids(ama)).toEqual(['wf-enrich', 'wf-sync'])
      expect(await ids({ organizationId: 'org-globex', userId: 'u-cleo' })).toEqual([])
    })
  })

  describe('what a message can point to', () => {
    it('is what its workspace can use, by name, without the workflow itself', async () => {
      const { workspaceId, projectId, name } = (await h.adapter.getWorkflowById('wf-sync'))!
      const scope = { userId: 'u-ama', projectId, workspaceId }
      const search = async (over: object, text = name.slice(0, 3), except?: string) =>
        (
          await h.adapter.assistantMentions.search(
            { ...scope, ...over },
            { search: text, except, limit: 20 },
          )
        ).map(({ id }) => id)
      expect(await search({})).toContain('wf-sync')
      expect(await search({}, name, 'wf-sync')).not.toContain('wf-sync')
      expect(await search({ projectId: 'p-202', workspaceId: null })).not.toContain('wf-sync')
      expect(await search({}, '%')).toEqual([])
      const find = (projectIdAsked: string) =>
        h.adapter.assistantMentions.find({ ...scope, projectId: projectIdAsked }, ['wf-sync'])
      expect(await find(projectId)).toMatchObject([{ id: 'wf-sync' }])
      expect(await find('p-202')).toEqual([])
    })

    it('has the nodes of the last save, for who can open the workflow', async () => {
      const nodes = [
        { id: 'n1', name: 'Wait a bit', type: 'sleep' },
        { id: 'n2', name: 'Get leads', type: 'step' },
      ]
      await save(JSON.stringify({ nodes, trigger: { type: 'http' } }))
      const read = async (person: typeof ama, search = '') =>
        (await h.adapter.assistantMentions.nodes(person, 'wf-sync', { search, limit: 20 })).map(
          ({ kind, id }) => `${kind}:${id}`,
        )
      expect((await read(ama)).sort()).toEqual(['node:n1', 'node:n2', 'trigger:trigger'])
      expect((await read(ama))[0]).toBe('node:n2')
      expect(await read(ama, 'lead')).toEqual(['node:n2'])
      expect(await read({ organizationId: 'org-globex', userId: 'u-cleo' })).toEqual([])
    })

    it('has the nodes of a workflow whose code holds a NUL or half an emoji', async () => {
      const nodes = [
        { id: 'n1', name: 'Get leads', type: 'step', data: { code: '\u0000 \ud83d \\u0000 😀' } },
      ]
      await save(JSON.stringify({ nodes }))
      const found = await h.adapter.assistantMentions.nodes(ama, 'wf-sync', {
        search: '',
        limit: 20,
      })
      expect(found).toMatchObject([{ id: 'n1', name: 'Get leads' }])
    })
  })

  describe('changes that wait for the person', () => {
    const proposal = (over: object = {}) => ({
      workflowId: 'wf-sync',
      userId: 'u-ama',
      turnId: 't1',
      content: '{}',
      changes: '[{"id":"node:n1","state":"waiting"}]',
      revision: 'r1',
      updatedAt: NOW,
      opened: null,
      whileRunning: true,
      ...over,
    })
    const write = (over: object = {}) => h.adapter.assistantProposals.write(proposal(over) as never)
    const read = (userId = 'u-ama') => h.adapter.assistantProposals.read(userId, 'wf-sync', null)

    it.each([
      ['deploy', false],
      ['run', false],
      ['test', true],
    ] as const)('come before a press of %s: carried out is %s', async (kind, pressed) => {
      await started()
      await h.adapter.assistantActions.propose({
        id: 'a1',
        turnId: 't1',
        kind,
        targetId: 'wf-sync',
        input: '{}',
        facts: '{}',
        now: NOW,
        expiresAt: EXPIRES,
      })
      await write({ userId: 'u-ben' })
      await write()
      const press = () => h.adapter.assistantActions.press(ama, 'a1', LATER)
      expect((await press()) !== null).toBe(pressed)
      await write({ revision: 'r2', opened: 'r1', changes: '[{"id":"node:n1","state":"kept"}]' })
      expect((await press()) !== null).toBe(!pressed)
    })

    it('are one person’s, and leave the workflow as it is', async () => {
      const before = await draft()
      await begin('t1', 'c1', { newChat: { title: 'First' }, workflowId: 'wf-sync' })
      expect(await write()).toBe(true)
      expect(await read()).toMatchObject({ direct: false, proposal: { revision: 'r1' } })
      expect((await read('u-ben')).proposal).toBeNull()
      expect(await h.adapter.assistantProposals.ofChat(ama, 'c1')).toMatchObject([
        { workflowId: 'wf-sync', turnId: 't1' },
      ])
      expect(await h.adapter.assistantProposals.ofChat(ben, 'c1')).toEqual([])
      expect(await h.adapter.assistantChats.latestAbout(ama, 'wf-sync')).toMatchObject({
        chatId: 'c1',
        waiting: true,
      })
      expect(await draft()).toEqual(before)
    })

    it('are written over the ones that were read only, and not once stopped', async () => {
      await started()
      expect(await write()).toBe(true)
      expect(await write({ revision: 'r2' })).toBe(false)
      expect(await write({ revision: 'r2', opened: 'older' })).toBe(false)
      expect(await write({ revision: 'r2', opened: 'r1' })).toBe(true)
      await h.adapter.assistantChats.stop(ama, 'c1', NOW)
      expect(await write({ revision: 'r3', opened: 'r2' })).toBe(false)
      expect(await write({ revision: 'r3', opened: 'r2', whileRunning: false })).toBe(true)
    })

    it('outlive the chat they were made in', async () => {
      await started()
      await write()
      await h.db.delete(h.schema.assistantChats).where(eq(h.schema.assistantChats.id, 'c1'))
      expect((await read()).proposal).toMatchObject({ turnId: null, revision: 'r1' })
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

  describe('an organization’s providers', () => {
    it('never show their key, and refuse an edit of an older one', async () => {
      expect(await settings().get('org-acme')).toEqual({ off: false, models: [] })
      expect(await settings().addModel('org-acme', 'm1', model())).toBe(true)
      expect(await settings().addModel('org-acme', 'm2', model({ name: 'ANTHROPIC' }))).toBe(false)
      const { key: _key, ...rest } = model({ models: ['m-2'], revision: 'r3', opened: 'r1' })
      const edit = (write: object, organizationId = 'org-acme') =>
        settings().editModel(organizationId, 'm1', { ...rest, ...write })
      expect(await edit({ opened: 'older' })).toBe('changed')
      expect(await edit({}, 'org-globex')).toBe('changed')
      expect(await edit({})).toBe('saved')
      const shown = await settings().get('org-acme')
      expect(shown.models).toMatchObject([{ models: ['m-2'], hasKey: true, revision: 'r3' }])
      expect(JSON.stringify(shown)).not.toContain('made-up-key')
      const rows = await h.db
        .select({ key: h.schema.assistantModels.key })
        .from(h.schema.assistantModels)
      expect(rows[0].key).not.toContain('made-up-key')
      expect(await settings().forUse('org-acme')).toMatchObject({
        model: { id: 'm1', key: 'made-up-key', readable: true },
      })
      expect((await settings().forUse('org-globex', 'm1')).model).toBeNull()
    })

    it('answer in the order they were connected, but never one that is off', async () => {
      await settings().addModel('org-acme', 'm1', model())
      await settings().addModel('org-acme', 'm2', model({ name: 'Second', now: LATER }))
      const used = async (id?: string) => {
        const { model: found, providersOff } = await settings().forUse('org-acme', id)
        return found?.id ?? { providersOff }
      }
      expect([await used(), await used('m2'), await used('gone')]).toEqual(['m1', 'm2', 'm1'])
      expect(await settings().setModelOff('org-globex', 'm1', true)).toBeNull()
      expect(await settings().setModelOff('org-acme', 'm1', true)).toBe('Anthropic')
      expect([await used(), await used('m1')]).toEqual(['m2', 'm2'])
      await settings().setModelOff('org-acme', 'm2', true)
      expect(await used()).toEqual({ providersOff: true })
      expect(await settings().removeModel('org-acme', 'm1', 'older')).toBeNull()
      expect(await settings().removeModel('org-acme', 'm1', 'r1')).toBe('Anthropic')
    })
  })
})
