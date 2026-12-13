import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  d1Harness,
  NOW,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// A timestamp built into a JSON object must read the same on every dialect:
// Postgres embeds its `timestamp` with no zone, which a browser outside UTC
// reads as its own local time.
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('timestamps inside JSON on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedDeployAccount(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('the org home’s first failing run carries UTC times', async () => {
    const summary = await h.adapter.orgHomeSummary({ id: 'org-acme' }, 'u-ama')
    const run = summary!.failing.first!.run
    expect(run.createdAt).toBe('2026-10-28T08:00:00.000Z')
    expect(run.updatedAt).toMatch(ISO_UTC)
  })

  it('a workspace overview’s failing and recent runs carry UTC times', async () => {
    const overview = await h.adapter.workspacePageOverview('ws-sales', NOW)
    expect(overview!.needsAttention.map((row) => row.run.createdAt)).toEqual([
      '2026-10-28T06:00:00.000Z',
    ])
    expect(overview!.recent.length).toBeGreaterThan(0)
    for (const run of overview!.recent) {
      expect(run.createdAt).toMatch(ISO_UTC)
      expect(run.updatedAt).toMatch(ISO_UTC)
    }
  })

  it('a workflow summary’s version and deploys carry UTC times', async () => {
    const summary = await h.adapter.workflowPageSummary('wf-enrich', NOW)
    expect(summary!.currentVersion!.createdAt).toBe(T0)
    expect(summary!.latestDeploy!.createdAt).toBe('2026-10-22T00:00:00.000Z')
    expect(summary!.lastSuccessfulDeploy!.createdAt).toBe('2026-10-22T00:00:00.000Z')
  })

  it('a person’s last activity carries a UTC time', async () => {
    await h.db.insert(h.schema.session).values({
      id: 's-ama',
      userId: 'u-ama',
      token: 't-ama',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: T0,
      updatedAt: '2026-10-27T09:30:00.000Z',
    })
    const people = await h.adapter.listWorkspacePeople('ws-sales')
    expect(people.find((person) => person.id === 'u-ama')!.lastActiveAt).toBe(
      '2026-10-27T09:30:00.000Z',
    )
    const [sales] = await h.adapter.listWorkspacesByProject('p-101', 'u-ama')
    expect(sales!.members.find((person) => person.id === 'u-ama')!.lastActiveAt).toBe(
      '2026-10-27T09:30:00.000Z',
    )
  })
})
