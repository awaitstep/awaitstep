import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { isForeignKeyViolation } from '../db-errors.js'
import {
  type CountedHarness,
  d1Harness,
  type Harness,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// Who calls whom, on both dialects: what a save records in its unit, what
// Delete and Unshare read back (and to whom they name it), and what a delete
// takes with it.

async function addOpsWorkflow(h: Harness, id: string, name: string) {
  await h.db.insert(h.schema.workflows).values({
    id,
    projectId: 'p-101',
    workspaceId: 'ws-ops',
    createdBy: 'u-ben',
    name,
    kind: 'workflow',
    createdAt: T0,
    updatedAt: T0,
  })
}

/** Ama owns Acme: every caller is hers to see named. */
const AMA = { userId: 'u-ama' }

let versions = 0

/** What a save of `caller` stores beside its new version: these calls, as its whole set. */
async function saveCalls(h: Harness, caller: string, calls: string[]) {
  await h.adapter.saveVersion({
    workflowId: caller,
    write: { as: 'new', id: `v-calls-${++versions}`, ir: '{}', createdBy: 'u-ama' },
    calls,
  })
}

const callers = (h: Harness, id: string, options?: { otherWorkspacesOnly?: boolean }) =>
  h.adapter.getWorkflowCallers(id, AMA, options)

async function share(h: Harness, id: string) {
  await h.db
    .update(h.schema.workflows)
    .set({ sharedAt: T0, sharedBy: 'u-ama' })
    .where(eq(h.schema.workflows.id, id))
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('workflow calls on %s', (_dialect, create) => {
  let h: CountedHarness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await create()
    await seed(h)
    await seedDeployAccount(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('makes the caller’s targets its whole set of calls, replacing what it called before', async () => {
    await saveCalls(h, 'wf-enrich', ['wf-sync', 'wf-fn'])
    expect(await callers(h, 'wf-sync')).toEqual({ count: 1, first: ['Lead enrichment'] })

    await saveCalls(h, 'wf-enrich', ['wf-fn'])
    expect((await callers(h, 'wf-sync')).count).toBe(0)
    expect((await callers(h, 'wf-fn')).count).toBe(1)

    await saveCalls(h, 'wf-enrich', [])
    expect(await callers(h, 'wf-fn')).toEqual({ count: 0, first: [] })
  })

  it('records one row however many of the caller’s nodes name the same target', async () => {
    await saveCalls(h, 'wf-enrich', ['wf-sync', 'wf-sync'])
    expect((await callers(h, 'wf-sync')).count).toBe(1)
  })

  it('leaves the calls as they were when the save’s version is no longer the one it means', async () => {
    await saveCalls(h, 'wf-enrich', ['wf-sync'])
    // A kept save whose text another save has since replaced: nothing follows it.
    const outcome = await h.adapter.saveVersion({
      workflowId: 'wf-enrich',
      write: { as: 'kept', latest: { id: `v-calls-${versions}`, ir: '{"stale":true}' } },
      calls: ['wf-fn'],
    })
    expect(outcome.version).toBeNull()
    expect((await callers(h, 'wf-sync')).count).toBe(1)
    expect((await callers(h, 'wf-fn')).count).toBe(0)
  })

  it('finds a target by the name it is deployed as, and only when that deploy succeeded', async () => {
    // d-2 is wf-enrich's newest successful deploy; d-3 is wf-sync's failed one.
    await saveCalls(h, 'wf-sync', ['D-2'])
    expect((await callers(h, 'wf-enrich')).count).toBe(1)

    // Named by its failed deploy, from another caller: not a call.
    await saveCalls(h, 'wf-enrich', ['d-3'])
    expect((await callers(h, 'wf-sync')).count).toBe(0)
  })

  it('records any workflow of the caller’s project, shared or not, and never another project’s or itself', async () => {
    await addOpsWorkflow(h, 'wf-ops', 'Order Flow')
    // Another workspace's, not shared yet: recorded, so sharing and then
    // unsharing it later still warns.
    await saveCalls(h, 'wf-ops', ['wf-sync'])
    expect((await callers(h, 'wf-sync')).count).toBe(1)
    await share(h, 'wf-sync')
    expect((await callers(h, 'wf-sync', { otherWorkspacesOnly: true })).count).toBe(1)

    // Another project, another organization, and itself: never.
    await saveCalls(h, 'wf-ops', ['wf-202', 'wf-g', 'wf-ops'])
    expect(await h.count('workflow_calls')).toBe(0)
  })

  it('names up to two of a target’s callers, in name order', async () => {
    await addOpsWorkflow(h, 'wf-ops', 'Order Flow')
    await addOpsWorkflow(h, 'wf-ops-b', 'Billing')
    await addOpsWorkflow(h, 'wf-ops-c', 'Nightly sync')
    for (const caller of ['wf-ops', 'wf-ops-b', 'wf-ops-c']) {
      await saveCalls(h, caller, ['wf-sync'])
    }
    expect(await callers(h, 'wf-sync')).toEqual({ count: 3, first: ['Billing', 'Nightly sync'] })
    // The same count and names ride on the larger Delete statement.
    expect((await h.adapter.getItemRemoval('wf-sync', AMA))?.calledBy).toEqual({
      count: 3,
      first: ['Billing', 'Nightly sync'],
    })
  })

  it('counts every caller but names only those the reader may open', async () => {
    await addOpsWorkflow(h, 'wf-ops', 'Order Flow')
    await saveCalls(h, 'wf-ops', ['wf-sync'])
    await saveCalls(h, 'wf-enrich', ['wf-sync'])
    // A key held to Sales: Ops's caller is counted, not named.
    const salesKey = { userId: 'u-ama', workspaceIds: ['ws-sales'] }
    expect(await h.adapter.getWorkflowCallers('wf-sync', salesKey)).toEqual({
      count: 2,
      first: ['Lead enrichment'],
    })
    expect((await h.adapter.getItemRemoval('wf-sync', salesKey))?.calledBy).toEqual({
      count: 2,
      first: ['Lead enrichment'],
    })
    // Someone with no standing in the organization sees no name at all.
    expect(await h.adapter.getWorkflowCallers('wf-sync', { userId: 'u-cleo' })).toEqual({
      count: 2,
      first: [],
    })
  })

  it('counts other workspaces’ callers only, for Unshare', async () => {
    await addOpsWorkflow(h, 'wf-ops', 'Order Flow')
    await saveCalls(h, 'wf-ops', ['wf-sync'])
    // Its own workspace's caller: unsharing does not break it.
    await saveCalls(h, 'wf-enrich', ['wf-sync'])

    expect((await callers(h, 'wf-sync')).count).toBe(2)
    expect(await callers(h, 'wf-sync', { otherWorkspacesOnly: true })).toEqual({
      count: 1,
      first: ['Order Flow'],
    })
  })

  it('reads the callers in one statement, for both Delete and Unshare', async () => {
    // D1's harness counts no statements; the other two prove the count.
    if (!h.statements) return
    await saveCalls(h, 'wf-sync', ['wf-enrich'])
    h.statements.n = 0
    await callers(h, 'wf-enrich', { otherWorkspacesOnly: true })
    expect(h.statements.n).toBe(1)

    h.statements.n = 0
    await h.adapter.getItemRemoval('wf-enrich', AMA)
    expect(h.statements.n).toBe(1)
  })

  it('reports who calls it to Delete, beside the rest of what deleting takes', async () => {
    await saveCalls(h, 'wf-sync', ['wf-enrich'])
    expect((await h.adapter.getItemRemoval('wf-enrich', AMA))?.calledBy).toEqual({
      count: 1,
      first: ['CRM sync'],
    })
    expect((await h.adapter.getItemRemoval('wf-draft', AMA))?.calledBy).toEqual({
      count: 0,
      first: [],
    })
  })

  it('tells a call to a workflow that is gone by its foreign-key error, which a save retries on', async () => {
    // What Postgres raises when a called workflow is deleted while a save's
    // unit runs: the save tries again, and the target is then simply absent.
    await expect(
      h.db
        .insert(h.schema.workflowCalls)
        .values({ callerWorkflowId: 'wf-sync', targetWorkflowId: 'wf-gone' }),
    ).rejects.toSatisfy(isForeignKeyViolation)
  })

  it('takes the rows with it when either side is deleted', async () => {
    await saveCalls(h, 'wf-sync', ['wf-enrich'])
    await saveCalls(h, 'wf-fn', ['wf-enrich'])
    expect(await h.count('workflow_calls')).toBe(2)

    await h.db.delete(h.schema.workflows).where(eq(h.schema.workflows.id, 'wf-sync'))
    expect(await h.count('workflow_calls')).toBe(1)

    await h.db.delete(h.schema.workflows).where(eq(h.schema.workflows.id, 'wf-enrich'))
    expect(await h.count('workflow_calls')).toBe(0)
  })
})
