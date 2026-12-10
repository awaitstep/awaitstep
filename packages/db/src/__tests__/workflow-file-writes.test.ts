import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { WorkflowFileWrite } from '../types.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// A project file write is judged where it lands: its precondition and the
// project's caps ride in the statement, a delete clears the setting the file
// stood in for with it, and a handler conversion is all or nothing.

const LIMITS = { maxFiles: 3, maxTotalBytes: 100 }
const WF = 'wf-sync'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('workflow file writes on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const file = (path: string, source = 'export {}', workflowId = WF) => ({
    id: `${workflowId}:${path}:${source.length}`,
    workflowId,
    path,
    source,
    hash: `hash-of-${source}`,
    size: source.length,
  })
  const write = (
    path: string,
    source = 'export {}',
    extra: Partial<Omit<WorkflowFileWrite, 'file'>> = {},
  ) =>
    h.adapter.writeWorkflowFile({ file: file(path, source), mode: 'put', limits: LIMITS, ...extra })
  const sources = async (workflowId = WF) =>
    Object.fromEntries(
      (await h.adapter.listWorkflowFiles(workflowId)).map((f) => [f.path, f.source]),
    )
  const settings = async () => {
    const [row] = await h.db
      .select({
        triggerCode: h.schema.workflows.triggerCode,
        dependencies: h.schema.workflows.dependencies,
      })
      .from(h.schema.workflows)
      .where(eq(h.schema.workflows.id, WF))
    return row
  }

  describe('the write’s own condition', () => {
    it('creates only where the path is free, replaces only what is stored, and puts either way', async () => {
      expect(await write('a.ts', 'one', { mode: { replace: '*' } })).toBeNull()
      const created = await write('a.ts', 'one', { mode: 'create' })
      expect(created).toMatchObject({ path: 'a.ts', hash: 'hash-of-one', size: 3 })
      expect(created).not.toHaveProperty('source')
      expect(await write('a.ts', 'two', { mode: 'create' })).toBeNull()
      expect(await write('a.ts', 'two', { mode: { replace: 'hash-of-stale' } })).toBeNull()
      expect(await sources()).toEqual({ 'a.ts': 'one' })

      const replaced = await write('a.ts', 'two', { mode: { replace: 'hash-of-one' } })
      // A replaced row keeps its identity.
      expect(replaced).toMatchObject({ id: created!.id, hash: 'hash-of-two' })
      expect(await write('a.ts', 'three', { mode: { replace: '*' } })).toMatchObject({ size: 5 })
      expect(await write('a.ts', 'four')).toMatchObject({ id: created!.id, hash: 'hash-of-four' })
      expect(await write('b.ts', 'five')).toMatchObject({ path: 'b.ts' })
      expect(await sources()).toEqual({ 'a.ts': 'four', 'b.ts': 'five' })
    })

    it('writes nothing for a workflow that is gone', async () => {
      expect(
        await h.adapter.writeWorkflowFile({
          file: file('a.ts', 'x', 'wf-gone'),
          mode: 'put',
          limits: LIMITS,
        }),
      ).toBeNull()
      expect(await h.count('workflow_files')).toBe(0)
    })
  })

  describe('the project’s caps, in the write', () => {
    it('refuses a new file past the count, but still replaces a stored one', async () => {
      for (const path of ['a.ts', 'b.ts', 'c.ts']) expect(await write(path, 'x')).not.toBeNull()
      expect(await write('d.ts', 'x')).toBeNull()
      expect(await write('d.ts', 'x', { mode: 'create' })).toBeNull()
      expect(await write('c.ts', 'yy')).toMatchObject({ size: 2 })
      expect(await write('c.ts', 'zzz', { mode: { replace: 'hash-of-yy' } })).toMatchObject({
        size: 3,
      })
      expect(Object.keys(await sources())).toEqual(['a.ts', 'b.ts', 'c.ts'])
    })

    it('still replaces a file of a project that is already past the count', async () => {
      // Seeds and reverts write without the cap, so a project can sit above it.
      await h.adapter.upsertWorkflowFiles(
        ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map((path) => file(path, 'x')),
      )
      expect(await write('a.ts', 'yy')).toMatchObject({ size: 2 })
      expect(await write('a.ts', 'zzz', { mode: { replace: '*' } })).toMatchObject({ size: 3 })
      expect(await write('e.ts', 'x')).toBeNull()
    })

    it('refuses bytes past the total, counting the replaced file once', async () => {
      expect(await write('a.ts', 'x'.repeat(60))).not.toBeNull()
      expect(await write('b.ts', 'x'.repeat(41))).toBeNull()
      expect(await write('b.ts', 'x'.repeat(40))).not.toBeNull()
      // Replacing a.ts frees its 60 bytes: 40 + 60 fits, 40 + 61 does not.
      expect(await write('a.ts', 'y'.repeat(61))).toBeNull()
      expect(await write('a.ts', 'y'.repeat(61), { mode: { replace: '*' } })).toBeNull()
      expect(await write('a.ts', 'y'.repeat(60))).toMatchObject({ size: 60 })
    })

    it('counts only this workflow’s files', async () => {
      await h.adapter.upsertWorkflowFiles(
        ['a.ts', 'b.ts', 'c.ts'].map((path) => file(path, 'x'.repeat(30), 'wf-enrich')),
      )
      expect(await write('a.ts', 'x'.repeat(100))).toMatchObject({ size: 100 })
    })
  })

  describe('a delete', () => {
    beforeEach(async () => {
      await h.db
        .update(h.schema.workflows)
        .set({ triggerCode: 'legacy', dependencies: '{"zod":"^4.0.0"}' })
        .where(eq(h.schema.workflows.id, WF))
      await write('handlers.ts', 'one')
    })

    it('removes the file, only while it has the expected hash', async () => {
      const remove = (expectedHash?: string) =>
        h.adapter.deleteWorkflowFile({
          workflowId: WF,
          path: 'handlers.ts',
          ...(expectedHash && { expectedHash }),
        })
      expect(await remove('hash-of-stale')).toBe(false)
      expect(await sources()).toEqual({ 'handlers.ts': 'one' })
      // The same path of another workflow is not this one's file.
      expect(
        await h.adapter.deleteWorkflowFile({ workflowId: 'wf-enrich', path: 'handlers.ts' }),
      ).toBe(false)
      expect(await sources()).toEqual({ 'handlers.ts': 'one' })
      expect(await remove('hash-of-one')).toBe(true)
      expect(await remove()).toBe(false)
      // Nothing asked for the setting to be cleared.
      expect(await settings()).toEqual({ triggerCode: 'legacy', dependencies: '{"zod":"^4.0.0"}' })
    })

    it('clears the setting the file stood in for with the file, and only then', async () => {
      const remove = (expectedHash?: string, path = 'handlers.ts') =>
        h.adapter.deleteWorkflowFile({
          workflowId: WF,
          path,
          ...(expectedHash && { expectedHash }),
          retire: { triggerCode: null },
        })
      // A stale hash, and a file that is not there: the setting stays.
      expect(await remove('hash-of-stale')).toBe(false)
      expect(await remove(undefined, 'missing.ts')).toBe(false)
      expect((await settings()).triggerCode).toBe('legacy')

      expect(await remove('hash-of-one')).toBe(true)
      expect(await settings()).toEqual({ triggerCode: null, dependencies: '{"zod":"^4.0.0"}' })
      expect(await sources()).toEqual({})
    })
  })

  describe('a handler conversion', () => {
    const modules = [file('handlers/fetch.ts', 'fetch'), file('handlers/queue/orders.ts', 'queue')]
    const configOf = async () => {
      const row = await h.adapter.getDeploymentConfig(WF, 'c-seed')
      return row?.config
    }

    beforeEach(async () => {
      await seedDeployAccount(h)
      await h.adapter.upsertDeploymentConfig({
        id: 'dc-1',
        workflowId: WF,
        connectionId: 'c-seed',
        provider: 'cloudflare',
        config: '{"before":true}',
        updatedBy: 'u-ama',
      })
      await write('handlers.ts', 'annotated')
    })

    it('writes the modules and the folded settings and removes the file, together', async () => {
      const files = await h.adapter.convertWorkflowHandlers({
        workflowId: WF,
        replaces: { path: 'handlers.ts', hash: 'hash-of-annotated' },
        files: modules,
        configs: [{ id: 'dc-1', config: '{"after":true}' }],
      })
      expect(files!.map((f) => f.path)).toEqual(['handlers/fetch.ts', 'handlers/queue/orders.ts'])
      expect(files![0]).not.toHaveProperty('source')
      expect(await sources()).toEqual({
        'handlers/fetch.ts': 'fetch',
        'handlers/queue/orders.ts': 'queue',
      })
      expect(await configOf()).toBe('{"after":true}')
      // Who last saved the settings is not the conversion's to change.
      expect((await h.adapter.getDeploymentConfig(WF, 'c-seed'))!.updatedBy).toBe('u-ama')
    })

    it('stores settings for an account with none, and leaves a row stored meanwhile as it is', async () => {
      const seed = { id: 'dc-new', connectionId: 'c-seed', provider: 'cloudflare' }
      await h.db.delete(h.schema.deploymentConfigs)
      const stale = await h.adapter.convertWorkflowHandlers({
        workflowId: WF,
        replaces: { path: 'handlers.ts', hash: 'hash-of-stale' },
        files: modules,
        configs: [],
        seeds: [{ ...seed, config: '{"seeded":true}' }],
      })
      expect(stale).toBeNull()
      expect(await configOf()).toBeUndefined()

      const files = await h.adapter.convertWorkflowHandlers({
        workflowId: WF,
        replaces: { path: 'handlers.ts', hash: 'hash-of-annotated' },
        files: modules,
        configs: [],
        seeds: [{ ...seed, config: '{"seeded":true}' }],
      })
      // The modules come back past the seeds' own results.
      expect(files!.map((f) => f.path)).toEqual(['handlers/fetch.ts', 'handlers/queue/orders.ts'])
      expect(await configOf()).toBe('{"seeded":true}')
    })

    it('leaves a row another save stored first, whatever the seed says', async () => {
      const files = await h.adapter.convertWorkflowHandlers({
        workflowId: WF,
        replaces: { path: 'handlers.ts', hash: 'hash-of-annotated' },
        files: modules,
        configs: [],
        seeds: [
          { id: 'dc-new', connectionId: 'c-seed', provider: 'cloudflare', config: '{"x":1}' },
        ],
      })
      expect(files!.map((f) => f.path)).toEqual(['handlers/fetch.ts', 'handlers/queue/orders.ts'])
      expect(await configOf()).toBe('{"before":true}')
    })

    it('writes nothing at all when the file changed since it was read', async () => {
      // A module path that already exists must keep its content too.
      await write('handlers/fetch.ts', 'mine')
      const files = await h.adapter.convertWorkflowHandlers({
        workflowId: WF,
        replaces: { path: 'handlers.ts', hash: 'hash-of-stale' },
        files: modules,
        configs: [{ id: 'dc-1', config: '{"after":true}' }],
      })
      expect(files).toBeNull()
      expect(await sources()).toEqual({ 'handlers.ts': 'annotated', 'handlers/fetch.ts': 'mine' })
      expect(await configOf()).toBe('{"before":true}')
    })

    it('converts a setting with no file to replace, and leaves another workflow’s settings alone', async () => {
      await h.adapter.deleteWorkflowFile({ workflowId: WF, path: 'handlers.ts' })
      const files = await h.adapter.convertWorkflowHandlers({
        workflowId: 'wf-enrich',
        files: [file('handlers/fetch.ts', 'fetch', 'wf-enrich')],
        // A row id of another workflow's settings is not written.
        configs: [{ id: 'dc-1', config: '{"after":true}' }],
      })
      expect(files!.map((f) => f.path)).toEqual(['handlers/fetch.ts'])
      expect(await configOf()).toBe('{"before":true}')
    })

    it('runs as one transaction on Postgres, holding the workflow', async () => {
      if (!h.queries) return
      h.queries.length = 0
      await h.adapter.convertWorkflowHandlers({
        workflowId: WF,
        replaces: { path: 'handlers.ts', hash: 'hash-of-annotated' },
        files: modules,
        configs: [{ id: 'dc-1', config: '{"after":true}' }],
      })
      expect(h.queries.map((query) => query.split(' ')[0])).toEqual([
        'select',
        'update',
        'insert',
        'insert',
        'delete',
      ])
      expect(h.queries[0]).toMatch(/for no key update/)
    })
  })

  it('reads a file’s hash without its text', async () => {
    await write('a.ts', 'one')
    expect(await h.adapter.getWorkflowFileHash(WF, 'a.ts')).toBe('hash-of-one')
    expect(await h.adapter.getWorkflowFileHash(WF, 'b.ts')).toBeNull()
    expect(await h.adapter.getWorkflowFileHash('wf-enrich', 'a.ts')).toBeNull()
  })
})
