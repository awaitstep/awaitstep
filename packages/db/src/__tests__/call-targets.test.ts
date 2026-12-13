import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  type CountedHarness,
  d1Harness,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// What a call node may pick, what a deploy binds and what a save warns about,
// on every dialect. The caller is CRM sync, in Sales (project 101). Seeded:
// Lead enrichment (Sales) live on "Seed account" at v2, Draft and the
// function Webhook relay (Sales), Nightly (project 202), Globex flow (Globex).

type H = CountedHarness & { dispose?: () => Promise<void> }

const EMAIL = { name: 'email', type: 'string', format: 'email' }
const SEATS = { name: 'seats', type: 'integer', required: false, default: 1 }

async function setUp(h: H) {
  await seed(h)
  await seedDeployAccount(h)
  const at = { createdAt: T0, updatedAt: T0 }
  const ops = (id: string, name: string, kind: 'workflow' | 'script', shared: boolean) => ({
    id,
    projectId: 'p-101',
    workspaceId: 'ws-ops',
    createdBy: 'u-ben',
    name,
    kind,
    ...(shared && { sharedAt: T0, sharedBy: 'u-ben' }),
    ...at,
  })
  await h.db
    .insert(h.schema.workflows)
    .values([
      ops('wf-score', 'Score lead', 'workflow', true),
      ops('wf-private', 'Private ops', 'workflow', false),
      ops('fn-crm', 'CRM push', 'script', true),
    ])
  await h.db.insert(h.schema.connections).values({
    id: 'c-two',
    organizationId: 'org-acme',
    provider: 'cloudflare',
    name: 'Acme production',
    credentials: '{}',
    createdBy: 'u-ama',
    ...at,
  })
  const dep = (id: string, workflowId: string, connectionId: string, extra = {}) => ({
    id,
    workflowId,
    connectionId,
    versionNumber: 4,
    serviceName: `awaitstep-${workflowId}`,
    status: 'success',
    createdAt: '2026-10-23T00:00:00.000Z',
    ...extra,
  })
  // Score lead's v3 is live on Acme production; its current v4 has taken another input since.
  const version = (id: string, n: number, trigger: unknown) => ({
    id,
    workflowId: 'wf-score',
    version: n,
    ir: JSON.stringify({ metadata: { name: 'Score lead' }, nodes: [], edges: [], trigger }),
    createdAt: T0,
  })
  await h.db
    .insert(h.schema.workflowVersions)
    .values([
      version('v-score-3', 3, { inputs: [EMAIL], http: { method: 'POST' } }),
      version('v-score-4', 4, { inputs: [EMAIL, SEATS] }),
    ])
  await h.db
    .update(h.schema.workflows)
    .set({ currentVersionId: 'v-score-4' })
    .where(eq(h.schema.workflows.id, 'wf-score'))
  await h.db.insert(h.schema.deployments).values([
    dep('d-score', 'wf-score', 'c-two', {
      versionId: 'v-score-3',
      deployedName: 'awaitstep-wf-score',
      entryClass: 'ScoreLead',
    }),
    dep('d-private', 'wf-private', 'c-two'),
    // The caller is live on Acme production only.
    dep('d-sync', 'wf-sync', 'c-two'),
  ])
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('call targets on %s', (_dialect, create) => {
  let h: H

  beforeEach(async () => {
    h = (await create()) as H
    await setUp(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('lists what the caller may pick: its own workspace first, then what others share, never itself', async () => {
    expect(await h.adapter.listCallOptions('wf-sync', 'org-acme', 'workflow')).toEqual([
      { id: 'wf-draft', name: 'Draft', sharedFrom: null, workspaceSlug: 'sales', liveOn: [] },
      {
        id: 'wf-enrich',
        name: 'Lead enrichment',
        sharedFrom: null,
        workspaceSlug: 'sales',
        // Its newest successful deploy there is v2, not v1.
        liveOn: [{ account: 'Seed account', version: 2 }],
      },
      {
        id: 'wf-score',
        name: 'Score lead',
        sharedFrom: 'Ops',
        workspaceSlug: 'ops',
        liveOn: [{ account: 'Acme production', version: 4 }],
      },
    ])
  })

  it('lists functions for a Call Function, never workflows', async () => {
    const options = await h.adapter.listCallOptions('wf-sync', 'org-acme', 'script')
    expect(options.map((option) => [option.id, option.sharedFrom])).toEqual([
      ['wf-fn', null],
      ['fn-crm', 'Ops'],
    ])
  })

  it('reads one picked target as the picker lists it, and nothing once out of reach or another kind', async () => {
    expect(await h.adapter.getCallOption('wf-sync', 'org-acme', 'workflow', 'wf-score')).toEqual({
      id: 'wf-score',
      name: 'Score lead',
      sharedFrom: 'Ops',
      workspaceSlug: 'ops',
      liveOn: [{ account: 'Acme production', version: 4 }],
    })
    expect(
      await h.adapter.getCallOption('wf-sync', 'org-acme', 'workflow', 'wf-private'),
    ).toBeNull()
    expect(await h.adapter.getCallOption('wf-sync', 'org-acme', 'script', 'wf-score')).toBeNull()
  })

  it('lists nothing for a workflow of another organization', async () => {
    expect(await h.adapter.listCallOptions('wf-sync', 'org-globex', 'workflow')).toEqual([])
  })

  it('resolves picked targets in reach to their newest deploy on the account, leaving out the rest', async () => {
    const asked = ['wf-enrich', 'wf-score', 'wf-private', 'wf-202', 'wf-g', 'nope']
    const onSeed = await h.adapter.resolveCallTargets('wf-sync', 'org-acme', 'c-seed', asked)
    expect(sorted(onSeed)).toEqual([
      {
        id: 'wf-enrich',
        name: 'Lead enrichment',
        kind: 'workflow',
        serviceName: 'd-2',
        deployedName: null,
        entryClass: null,
        liveInputs: null,
        liveMethod: null,
      },
      {
        id: 'wf-score',
        name: 'Score lead',
        kind: 'workflow',
        serviceName: null,
        deployedName: null,
        entryClass: null,
        liveInputs: null,
        liveMethod: null,
      },
    ])
    const onTwo = await h.adapter.resolveCallTargets('wf-sync', 'org-acme', 'c-two', ['wf-score'])
    expect(onTwo).toEqual([
      {
        id: 'wf-score',
        name: 'Score lead',
        kind: 'workflow',
        serviceName: 'awaitstep-wf-score',
        deployedName: 'awaitstep-wf-score',
        entryClass: 'ScoreLead',
        // What the version live there takes, not the current one.
        liveInputs: [EMAIL],
        liveMethod: 'POST',
      },
    ])
  })

  it('reads what a target’s current version takes, and nothing of one out of reach', async () => {
    const rows = await h.adapter.listCallTargetInputs('wf-sync', 'org-acme', [
      'wf-score',
      'wf-draft',
      'wf-private',
      'wf-202',
      'wf-g',
    ])
    expect(sorted(rows)).toEqual([
      { id: 'wf-draft', name: 'Draft', kind: 'workflow', inputs: null, method: null },
      {
        id: 'wf-score',
        name: 'Score lead',
        kind: 'workflow',
        inputs: [EMAIL, SEATS],
        method: null,
      },
    ])
  })

  it('names the targets not live where the caller is, and those live nowhere', async () => {
    const rows = await h.adapter.listCallTargetsNotLive('wf-sync', 'org-acme', [
      'wf-enrich',
      'wf-score',
      'wf-draft',
      'wf-private',
    ])
    expect(sorted(rows)).toEqual([
      { id: 'wf-draft', name: 'Draft', missingOn: ['Acme production'], liveAnywhere: false },
      {
        id: 'wf-enrich',
        name: 'Lead enrichment',
        missingOn: ['Acme production'],
        liveAnywhere: true,
      },
    ])
  })

  it('answers each read in one statement', async () => {
    // D1's harness counts no statements; the other two prove the count.
    if (!h.statements) return
    for (const read of [
      () => h.adapter.listCallOptions('wf-sync', 'org-acme', 'workflow'),
      () => h.adapter.resolveCallTargets('wf-sync', 'org-acme', 'c-two', ['wf-score']),
      () => h.adapter.listCallTargetsNotLive('wf-sync', 'org-acme', ['wf-enrich']),
      () => h.adapter.listCallTargetInputs('wf-sync', 'org-acme', ['wf-score']),
    ]) {
      h.statements.n = 0
      await read()
      expect(h.statements.n).toBe(1)
    }
  })
})

function sorted<T extends { id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.id.localeCompare(b.id))
}
