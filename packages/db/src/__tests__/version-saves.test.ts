import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { isUniqueViolation } from '../db-errors.js'
import type { VersionSave, WorkflowVersion } from '../types.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// A save writes the version row, the current-version pointer, the project
// files and the library usage rows as one unit. The seed's CRM sync has one
// version (`v-sync-1`, `{}`) that never went out (its one deploy failed);
// Lead enrichment's two both went out.

const NEW_IR = '{"saved":true}'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('a version save on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const file = (workflowId: string, path: string, source = 'export {}') => ({
    id: `${workflowId}:${path}`,
    workflowId,
    path,
    source,
    hash: `hash-of-${source}`,
    size: source.length,
  })
  // Seeded ids name their workflow: v-sync-1 is wf-sync's.
  const version = async (id: string) =>
    (await h.adapter.getWorkflowVersion(id.replace(/^v-/, 'wf-').replace(/-[^-]+$/, ''), id))!
  const current = async (id: string) => (await h.adapter.getWorkflowById(id))!.currentVersionId
  const paths = async (workflowId: string) =>
    (await h.adapter.listWorkflowFiles(workflowId)).map((stored) => stored.path)
  const usageSlugs = async (workflowId: string) =>
    (
      await h.db
        .select({ slug: h.schema.libraryUsages.slug })
        .from(h.schema.libraryUsages)
        .where(eq(h.schema.libraryUsages.workflowId, workflowId))
    )
      .map((row: { slug: string | null }) => row.slug)
      .sort()
  const over = async (extra: Partial<VersionSave> = {}, latest?: WorkflowVersion) =>
    h.adapter.saveVersion({
      workflowId: 'wf-sync',
      write: {
        as: 'over',
        latest: latest ?? (await version('v-sync-1')),
        ir: NEW_IR,
        createdBy: 'u-ama',
      },
      ...extra,
    })

  describe('over a draft', () => {
    it('saves the text, the seeds and the uses together, and answers the row as saved', async () => {
      const { version: saved, filesWritten } = await over({
        seeds: [file('wf-sync', 'handlers/fetch.ts')],
        uses: { slugs: ['lead-scoring', 'lead-scoring', 'dates'], nodeItemIds: [] },
      })
      expect(saved).toMatchObject({
        id: 'v-sync-1',
        workflowId: 'wf-sync',
        version: 1,
        ir: NEW_IR,
        createdBy: 'u-ama',
        locked: 0,
      })
      expect(saved!.createdAt).not.toBe(T0)
      expect(filesWritten).toBe(1)
      expect(await version('v-sync-1')).toMatchObject({ ir: NEW_IR, createdAt: saved!.createdAt })
      expect(await paths('wf-sync')).toEqual(['handlers/fetch.ts'])
      expect(await usageSlugs('wf-sync')).toEqual(['dates', 'lead-scoring'])
    })

    it('writes nothing at all when the text moved since it was read', async () => {
      const read = await version('v-sync-1')
      await h.adapter.saveVersion({
        workflowId: 'wf-sync',
        write: { as: 'kept', latest: read },
        uses: { slugs: ['theirs'], nodeItemIds: [] },
      })
      await h.db
        .update(h.schema.workflowVersions)
        .set({ ir: '{"other":1}' })
        .where(eq(h.schema.workflowVersions.id, 'v-sync-1'))
      const outcome = await over(
        {
          seeds: [file('wf-sync', 'handlers/fetch.ts')],
          uses: { slugs: ['mine'], nodeItemIds: [] },
        },
        read,
      )
      expect(outcome).toEqual({ version: null, filesWritten: 0 })
      expect(await version('v-sync-1')).toMatchObject({ ir: '{"other":1}', createdBy: null })
      expect(await paths('wf-sync')).toEqual([])
      expect(await usageSlugs('wf-sync')).toEqual(['theirs'])
    })

    it('writes nothing once a newer version exists for the workflow', async () => {
      const read = await version('v-sync-1')
      await h.adapter.createVersion({ id: 'v-sync-2', workflowId: 'wf-sync', version: 2, ir: '{}' })
      const outcome = await over({ seeds: [file('wf-sync', 'handlers/fetch.ts')] }, read)
      expect(outcome).toEqual({ version: null, filesWritten: 0 })
      expect((await version('v-sync-1')).ir).toBe('{}')
      expect(await paths('wf-sync')).toEqual([])
    })

    it('writes nothing once the draft went out on an account after it was read', async () => {
      const read = await version('v-sync-1')
      await h.db
        .update(h.schema.deployments)
        .set({ status: 'success' })
        .where(eq(h.schema.deployments.id, 'd-3'))
      const outcome = await over({ uses: { slugs: ['mine'], nodeItemIds: [] } }, read)
      expect(outcome.version).toBeNull()
      expect((await version('v-sync-1')).ir).toBe('{}')
      expect(await usageSlugs('wf-sync')).toEqual([])
    })

    it('ignores another workflow’s newer versions and deploys', async () => {
      // Lead enrichment is at version 2 and live; CRM sync's draft is still its own.
      expect((await over()).version?.ir).toBe(NEW_IR)
    })

    it('keeps a stored path’s content and swaps only a file that still has the hash read', async () => {
      await h.adapter.upsertWorkflowFiles([
        file('wf-sync', 'handlers/fetch.ts', 'theirs'),
        file('wf-sync', 'handlers/queue.ts', 'stock'),
        file('wf-sync', 'handlers/cron.ts', 'stock'),
        file('wf-sync', 'handlers/email.ts', 'edited'),
      ])
      const { filesWritten } = await over({
        seeds: [file('wf-sync', 'handlers/fetch.ts', 'seed'), file('wf-sync', 'lib/a.ts', 'seed')],
        swaps: [
          {
            path: 'handlers/queue.ts',
            expectedHash: 'hash-of-stock',
            file: file('wf-sync', 'handlers/queue.ts', 'swapped'),
          },
          { path: 'handlers/cron.ts', expectedHash: 'hash-of-stock', file: null },
          { path: 'handlers/email.ts', expectedHash: 'hash-of-stock', file: null },
        ],
      })
      // lib/a.ts created, queue.ts swapped, cron.ts removed; fetch.ts and email.ts left alone.
      expect(filesWritten).toBe(3)
      const stored = Object.fromEntries(
        (await h.adapter.listWorkflowFiles('wf-sync')).map((f) => [f.path, f.source]),
      )
      expect(stored).toEqual({
        'handlers/email.ts': 'edited',
        'handlers/fetch.ts': 'theirs',
        'handlers/queue.ts': 'swapped',
        'lib/a.ts': 'seed',
      })
    })
  })

  describe('a version kept as it is', () => {
    it('brings the files and uses in line while the version still holds the text', async () => {
      const outcome = await h.adapter.saveVersion({
        workflowId: 'wf-sync',
        write: { as: 'kept', latest: { id: 'v-sync-1', ir: '{}' } },
        seeds: [file('wf-sync', 'handlers/fetch.ts')],
        uses: { slugs: ['dates'], nodeItemIds: [] },
      })
      expect(outcome).toEqual({ version: null, filesWritten: 1 })
      expect(await paths('wf-sync')).toEqual(['handlers/fetch.ts'])
      expect(await usageSlugs('wf-sync')).toEqual(['dates'])
      expect((await version('v-sync-1')).createdAt).toBe(T0)
    })

    it('writes nothing once the version holds another text, or is no longer the newest', async () => {
      const stale = () =>
        h.adapter.saveVersion({
          workflowId: 'wf-sync',
          write: { as: 'kept', latest: { id: 'v-sync-1', ir: '{"old":1}' } },
          seeds: [file('wf-sync', 'handlers/fetch.ts')],
          swaps: [],
          uses: { slugs: ['dates'], nodeItemIds: [] },
        })
      expect(await stale()).toEqual({ version: null, filesWritten: 0 })
      await h.db
        .update(h.schema.workflowVersions)
        .set({ ir: '{"old":1}' })
        .where(eq(h.schema.workflowVersions.id, 'v-sync-1'))
      await h.adapter.createVersion({ id: 'v-sync-2', workflowId: 'wf-sync', version: 2, ir: '{}' })
      expect(await stale()).toEqual({ version: null, filesWritten: 0 })
      expect(await paths('wf-sync')).toEqual([])
      expect(await usageSlugs('wf-sync')).toEqual([])
    })
  })

  describe('a new version', () => {
    it('stores the row at the given number and points the workflow at it', async () => {
      await h.adapter.updateWorkflow('wf-enrich', { currentVersionId: 'v-enrich-2' })
      const { version: saved, filesWritten } = await h.adapter.saveVersion({
        workflowId: 'wf-enrich',
        write: { as: 'new', id: 'v-enrich-3', ir: NEW_IR, createdBy: 'u-ama', version: 3 },
        seeds: [file('wf-enrich', 'lib/a.ts')],
        uses: { slugs: ['dates'], nodeItemIds: [] },
      })
      expect(saved).toEqual(await version('v-enrich-3'))
      expect(saved).toMatchObject({ version: 3, ir: NEW_IR, createdBy: 'u-ama', locked: 0 })
      expect(filesWritten).toBe(1)
      expect(await current('wf-enrich')).toBe('v-enrich-3')
      expect(await paths('wf-enrich')).toEqual(['lib/a.ts'])
      expect(await usageSlugs('wf-enrich')).toEqual(['dates'])
    })

    it('follows a draft only while that draft still holds the text read', async () => {
      const read = await version('v-sync-1')
      const after = (id: string) =>
        h.adapter.saveVersion({
          workflowId: 'wf-sync',
          write: { as: 'new', id, ir: NEW_IR, createdBy: 'u-ama', version: 2, after: read },
          seeds: [file('wf-sync', 'lib/a.ts')],
          uses: { slugs: ['mine'], nodeItemIds: [] },
        })
      const pointer = await current('wf-sync')
      // Someone saved over the draft meanwhile: nothing of this save lands.
      await h.db
        .update(h.schema.workflowVersions)
        .set({ ir: '{"other":1}' })
        .where(eq(h.schema.workflowVersions.id, 'v-sync-1'))
      expect(await after('v-sync-2')).toEqual({ version: null, filesWritten: 0 })
      expect(await current('wf-sync')).toBe(pointer)
      expect(await h.adapter.getWorkflowVersion('wf-sync', 'v-sync-2')).toBeNull()
      expect(await paths('wf-sync')).toEqual([])
      expect(await usageSlugs('wf-sync')).toEqual([])

      await h.db
        .update(h.schema.workflowVersions)
        .set({ ir: read.ir })
        .where(eq(h.schema.workflowVersions.id, 'v-sync-1'))
      const { version: saved, filesWritten } = await after('v-sync-2')
      expect(saved).toMatchObject({ id: 'v-sync-2', version: 2, ir: NEW_IR })
      expect(saved).toEqual(await version('v-sync-2'))
      expect(filesWritten).toBe(1)
      expect(await current('wf-sync')).toBe('v-sync-2')
      expect(await usageSlugs('wf-sync')).toEqual(['mine'])
    })

    it('takes the next number when none is given, and replaces the whole file set', async () => {
      await h.adapter.upsertWorkflowFiles([
        file('wf-enrich', 'old.ts'),
        file('wf-sync', 'theirs.ts'),
      ])
      const { version: saved } = await h.adapter.saveVersion({
        workflowId: 'wf-enrich',
        write: { as: 'new', id: 'v-enrich-next', ir: '{}' },
        files: [file('wf-enrich', 'new.ts')],
      })
      expect(saved).toMatchObject({ version: 3, createdBy: null })
      expect(await current('wf-enrich')).toBe('v-enrich-next')
      expect(await paths('wf-enrich')).toEqual(['new.ts'])
      expect(await paths('wf-sync')).toEqual(['theirs.ts'])
      // An empty set clears the table.
      await h.adapter.saveVersion({
        workflowId: 'wf-enrich',
        write: { as: 'new', id: 'v-enrich-empty', ir: '{}' },
        files: [],
      })
      expect(await paths('wf-enrich')).toEqual([])
    })

    it('stores nothing when its number is taken, and says so as a unique violation', async () => {
      await h.adapter.updateWorkflow('wf-sync', { currentVersionId: 'v-sync-1' })
      const error = await h.adapter
        .saveVersion({
          workflowId: 'wf-sync',
          write: { as: 'new', id: 'v-sync-dup', ir: NEW_IR, version: 1 },
          seeds: [file('wf-sync', 'handlers/fetch.ts')],
          uses: { slugs: ['dates'], nodeItemIds: [] },
        })
        .then(
          () => null,
          (err: unknown) => err,
        )
      expect(isUniqueViolation(error)).toBe(true)
      expect(await h.adapter.getWorkflowVersion('wf-sync', 'v-sync-dup')).toBeNull()
      expect(await current('wf-sync')).toBe('v-sync-1')
      expect(await paths('wf-sync')).toEqual([])
      expect(await usageSlugs('wf-sync')).toEqual([])
    })

    it('keeps the version, the pointer and the old files when a file write fails', async () => {
      await h.adapter.updateWorkflow('wf-enrich', { currentVersionId: 'v-enrich-2' })
      await h.adapter.upsertWorkflowFiles([file('wf-enrich', 'old.ts')])
      await expect(
        h.adapter.saveVersion({
          workflowId: 'wf-enrich',
          write: { as: 'new', id: 'v-enrich-3', ir: NEW_IR },
          files: [file('wf-enrich', 'new.ts'), file('wf-gone', 'bad.ts')],
          uses: { slugs: ['dates'], nodeItemIds: [] },
        }),
      ).rejects.toThrow()
      expect(await h.adapter.getWorkflowVersion('wf-enrich', 'v-enrich-3')).toBeNull()
      expect(await current('wf-enrich')).toBe('v-enrich-2')
      expect(await paths('wf-enrich')).toEqual(['old.ts'])
      expect(await usageSlugs('wf-enrich')).toEqual([])
    })

    it('never moves the pointer back to a lower number', async () => {
      await h.adapter.updateWorkflow('wf-enrich', { currentVersionId: 'v-enrich-2' })
      await h.db
        .delete(h.schema.workflowVersions)
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      await h.adapter.saveVersion({
        workflowId: 'wf-enrich',
        write: { as: 'new', id: 'v-enrich-late', ir: '{}', version: 1 },
      })
      expect(await current('wf-enrich')).toBe('v-enrich-2')
      // Nor another workflow's.
      expect(await current('wf-sync')).not.toBe('v-enrich-late')
    })

    it('replaces 40 files and records 150 slugs within D1’s 100 parameters a statement', async () => {
      const many = Array.from({ length: 40 }, (_, i) => file('wf-enrich', `lib/f-${i}.ts`))
      const slugs = Array.from({ length: 150 }, (_, i) => `module-${i}`)
      const { filesWritten } = await h.adapter.saveVersion({
        workflowId: 'wf-enrich',
        write: { as: 'new', id: 'v-enrich-3', ir: '{}' },
        files: many,
        uses: { slugs, nodeItemIds: [] },
      })
      expect(filesWritten).toBe(40)
      expect(await h.count('workflow_files', "workflow_id = 'wf-enrich'")).toBe(40)
      expect(await h.count('library_usages', "workflow_id = 'wf-enrich'")).toBe(150)
    })
  })

  describe('library uses', () => {
    const item = (id: string, workspaceId: string | null) => ({
      id,
      projectId: 'p-101',
      workspaceId,
      kind: 'node' as const,
      name: id,
      slug: id,
      description: '',
      createdBy: 'u-ama',
      createdAt: T0,
      updatedAt: T0,
    })

    it('records only custom nodes in the workflow’s reach, and a rewrite replaces the whole set', async () => {
      await h.db
        .insert(h.schema.libraryItems)
        .values([item('notify', null), item('ops-node', 'ws-ops')])
      const record = (uses: { slugs: string[]; nodeItemIds: string[] }) =>
        h.adapter.saveVersion({
          workflowId: 'wf-enrich',
          write: { as: 'kept', latest: { id: 'v-enrich-2', ir: '{}' } },
          uses,
        })
      await record({ slugs: ['dates'], nodeItemIds: ['notify', 'ops-node', 'nowhere'] })
      const nodes = async () =>
        (
          await h.db
            .select({ nodeId: h.schema.libraryUsages.nodeId })
            .from(h.schema.libraryUsages)
            .where(eq(h.schema.libraryUsages.workflowId, 'wf-enrich'))
        )
          .map((row: { nodeId: string | null }) => row.nodeId)
          .filter(Boolean)
      expect(await nodes()).toEqual(['notify'])
      expect(await usageSlugs('wf-enrich')).toEqual(['dates', null])
      await record({ slugs: [], nodeItemIds: [] })
      expect(await h.count('library_usages', "workflow_id = 'wf-enrich'")).toBe(0)
    })
  })

  it('runs a draft save as one unit of statements', async () => {
    if (!h.queries) return
    const latest = await version('v-sync-1')
    h.queries.length = 0
    await h.adapter.saveVersion({
      workflowId: 'wf-sync',
      write: { as: 'over', latest, ir: NEW_IR, createdBy: 'u-ama' },
      uses: { slugs: ['dates'], nodeItemIds: [] },
    })
    // The row hold, the version, the usage delete and the usage insert, in one transaction.
    expect(h.queries.map((query) => query.split(' ')[0])).toEqual([
      'select',
      'update',
      'delete',
      'insert',
    ])
  })
})
