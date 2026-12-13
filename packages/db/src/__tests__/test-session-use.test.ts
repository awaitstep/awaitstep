import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
  type Harness,
} from './fixtures/workspaces-db.js'

// A use of a test session is one UPDATE that checks its owner, the place and the right to edit
// there: the same answer on every driver.

const CUTOFFS = {
  idle: '2026-10-19T11:45:00.000Z',
  started: '2026-10-19T08:00:00.000Z',
  starting: '2026-10-19T11:58:00.000Z',
}
const LAST_USED = '2026-10-19T11:59:00.000Z'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('using a test session on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  const session = (id: string, slot: number, lastUsedAt: string, userId = 'u-ama') => ({
    id,
    workflowId: 'wf-enrich',
    userId,
    runtime: 'sandbox',
    containerId: `test-${id}`,
    processId: 'proc',
    port: 8787,
    slot,
    status: 'running',
    createdAt: '2026-10-19T11:30:00.000Z',
    lastUsedAt,
  })
  const lastUsed = async (id: string) =>
    (await h.adapter.getOwnedTestSession(id, 'u-ama', 'p-101', CUTOFFS))?.session.lastUsedAt

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    // Ama (who runs Acme) has a session on "Lead enrichment", in Sales, in Project 101.
    await h.db
      .insert(h.schema.testSessions)
      .values([session('live', 0, LAST_USED), session('idle', 1, '2026-10-19T11:40:00.000Z')])
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('keeps a running session alive and answers it, only to its owner in its own place', async () => {
    // Another project, another workspace, someone else, a session that is not there: nothing is touched.
    expect(await h.adapter.useTestSession('live', 'u-ama', 'p-202', CUTOFFS)).toBeNull()
    expect(await h.adapter.useTestSession('live', 'u-ama', 'p-101', CUTOFFS, 'ws-ops')).toBeNull()
    expect(await h.adapter.useTestSession('live', 'u-ben', 'p-101', CUTOFFS)).toBeNull()
    expect(await h.adapter.useTestSession('missing', 'u-ama', 'p-101', CUTOFFS)).toBeNull()
    expect(await lastUsed('live')).toBe(LAST_USED)

    const used = await h.adapter.useTestSession('live', 'u-ama', 'p-101', CUTOFFS)
    expect(used).toMatchObject({ id: 'live', status: 'running', workflowId: 'wf-enrich' })
    expect(used!.lastUsedAt > LAST_USED).toBe(true)
    expect(await lastUsed('live')).toBe(used!.lastUsedAt)
    // Held to the workspace when the request is cut to one.
    expect(
      await h.adapter.useTestSession('live', 'u-ama', 'p-101', CUTOFFS, 'ws-sales'),
    ).not.toBeNull()
  })

  it('never keeps an expired session alive', async () => {
    expect(await h.adapter.useTestSession('idle', 'u-ama', 'p-101', CUTOFFS)).toBeNull()
    expect(await h.count('test_sessions', "id = 'idle' AND status = 'running'")).toBe(1)
  })
})
