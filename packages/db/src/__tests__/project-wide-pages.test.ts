import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// A project's runs and deployments, newest first across its workflows. On
// SQLite each workflow gives only its own newest page's worth, so the pages
// must still come out as one list: nothing skipped, nothing twice, whichever
// workflow holds the next rows.

const at = (minute: number) => `2026-11-01T00:${String(minute).padStart(2, '0')}:00.000Z`

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('a project’s newest-first pages on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await h.db.delete(h.schema.workflowRuns)
    await h.db.delete(h.schema.deployments)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  // One workflow holds more than a page, another shares a moment with it, a third has one row,
  // and another project's row must never show.
  const rows: [id: string, workflowId: string, minute: number][] = [
    ['a-1', 'wf-enrich', 1],
    ['a-2', 'wf-enrich', 2],
    ['a-3', 'wf-enrich', 3],
    ['a-4', 'wf-enrich', 5],
    ['a-5', 'wf-enrich', 6],
    ['b-1', 'wf-sync', 3],
    ['b-2', 'wf-sync', 4],
    ['c-1', 'wf-fn', 7],
    ['z-1', 'wf-202', 8],
  ]
  const newestFirst = ['c-1', 'a-5', 'a-4', 'b-2', 'b-1', 'a-3', 'a-2', 'a-1']

  async function everyPage(
    page: (cursor?: string) => Promise<{ data: { id: string }[]; nextCursor: string | null }>,
  ): Promise<string[][]> {
    const pages: string[][] = []
    let cursor: string | undefined
    do {
      const { data, nextCursor } = await page(cursor)
      pages.push(data.map((row) => row.id))
      cursor = nextCursor ?? undefined
    } while (cursor)
    return pages
  }

  it('pages its runs as one list across its workflows', async () => {
    // A row a statement: D1 binds at most 100 parameters in one.
    for (const [id, workflowId, minute] of rows) {
      await h.db.insert(h.schema.workflowRuns).values({
        id,
        workflowId,
        versionId: null,
        connectionId: null,
        instanceId: id,
        status: 'complete',
        createdAt: at(minute),
        updatedAt: at(minute),
      })
    }
    const pages = await everyPage((cursor) =>
      h.adapter.listRecentRunsByProject('p-101', { limit: 2, cursor }),
    )
    expect(pages).toEqual([
      ['c-1', 'a-5'],
      ['a-4', 'b-2'],
      ['b-1', 'a-3'],
      ['a-2', 'a-1'],
    ])
    // One page that holds them all, and one a single workflow more than fills.
    expect(
      (await h.adapter.listRecentRunsByProject('p-101', { limit: 50 })).data.map((r) => r.id),
    ).toEqual(newestFirst)
    expect(
      (
        await everyPage((cursor) =>
          h.adapter.listRecentRunsByProject('p-101', { limit: 3, cursor }),
        )
      ).flat(),
    ).toEqual(newestFirst)
  })

  it('pages its deployments as one list across its workflows, or one workspace’s', async () => {
    for (const [id, workflowId, minute] of rows) {
      await h.db.insert(h.schema.deployments).values({
        id,
        workflowId,
        versionId: null,
        versionNumber: 1,
        serviceName: id,
        status: 'success',
        createdAt: at(minute),
        updatedAt: at(minute),
      })
    }
    const pages = await everyPage((cursor) =>
      h.adapter.listRecentDeploymentsByProject('p-101', { limit: 2, cursor }),
    )
    expect(pages).toEqual([
      ['c-1', 'a-5'],
      ['a-4', 'b-2'],
      ['b-1', 'a-3'],
      ['a-2', 'a-1'],
    ])
    expect(
      (
        await everyPage((cursor) =>
          h.adapter.listRecentDeploymentsByProject(
            'p-101',
            { limit: 3, cursor },
            'u-ama',
            'ws-sales',
          ),
        )
      ).flat(),
    ).toEqual(newestFirst)
    // A workflow's own list reads the same rows in the same order.
    expect(
      (
        await everyPage((cursor) =>
          h.adapter.listDeploymentsByWorkflow('wf-enrich', { limit: 2, cursor }),
        )
      ).flat(),
    ).toEqual(['a-5', 'a-4', 'a-3', 'a-2', 'a-1'])
  })
})
