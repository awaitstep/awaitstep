import { eq } from 'drizzle-orm'
import { describe, it, expect, beforeEach, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { isUniqueViolation } from '../db-errors.js'
import { type Harness, pgHarness, seed, sqliteHarness } from './fixtures/workspaces-db.js'

// The version writes a save relies on, on both dialects. The seed's CRM sync
// has one version (`v-sync-1`, `{}`), Lead enrichment two, Draft none.

const LATER = '2026-10-25T00:00:00.000Z'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
])('versions adapter on %s', (_dialect, harness) => {
  let h: Harness

  beforeEach(async () => {
    h = await harness()
    await seed(h)
  })

  describe('getLatestVersion', () => {
    it('answers null for a workflow with no version', async () => {
      expect(await h.adapter.getLatestVersion('wf-draft')).toBeNull()
    })

    it('picks the highest version number even when an older row was saved more recently', async () => {
      await h.db
        .update(h.schema.workflowVersions)
        .set({ createdAt: LATER })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      const listed = await h.adapter.listVersionsByWorkflow('wf-enrich')
      expect(listed.data[0]!.id).toBe('v-enrich-1')
      expect((await h.adapter.getLatestVersion('wf-enrich'))!.id).toBe('v-enrich-2')
    })
  })

  describe('listVersionsByWorkflow', () => {
    it('lists what a list shows, never the graph', async () => {
      const { data } = await h.adapter.listVersionsByWorkflow('wf-enrich')
      expect(Object.keys(data[0]!).sort()).toEqual([
        'createdAt',
        'createdByName',
        'id',
        'locked',
        'version',
        'workflowId',
      ])
    })
  })

  describe('createVersion with an explicit number', () => {
    it('raises the unique violation a route reads as a lost race', async () => {
      const error = await h.adapter
        .createVersion({ id: 'v-sync-dup', workflowId: 'wf-sync', version: 1, ir: '{}' })
        .then(
          () => null,
          (err: unknown) => err,
        )
      expect(error).not.toBeNull()
      expect(isUniqueViolation(error)).toBe(true)
      expect(await h.adapter.getWorkflowVersion('wf-sync', 'v-sync-dup')).toBeNull()
    })
  })
})
