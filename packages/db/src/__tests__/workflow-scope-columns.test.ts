import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// Every workflow-scoped request reads the workflow to check access. That read
// leaves the variables (encrypted values included), trigger code,
// dependencies and legacy deploy config in the table: the handlers that
// build or answer with them read those four by primary key.

const BUILD_COLUMNS = {
  envVars: '[{"name":"TOKEN","value":"enc:hidden","isSecret":true}]',
  triggerCode: 'export default { fetch() {} }',
  dependencies: '{"zod":"^4.0.0"}',
  deployConfig: '{"route":"example.com/*"}',
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
] as const)('a request’s workflow scope on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await h.db
      .update(h.schema.workflows)
      .set(BUILD_COLUMNS)
      .where(eq(h.schema.workflows.id, 'wf-sync'))
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it.each([
    ['by the workflow alone', () => h.adapter.getWorkflowForUser('u-ama', 'wf-sync')],
    ['with its project', () => h.adapter.getWorkflowInProject('u-ama', 'wf-sync', { id: 'p-101' })],
  ])('leaves the variables and build columns unread %s', async (_how, read) => {
    const found = await read()
    const row = await h.adapter.getWorkflowById('wf-sync')
    const { envVars, triggerCode, dependencies, deployConfig, ...scope } = row!
    expect({ envVars, triggerCode, dependencies, deployConfig }).toEqual(BUILD_COLUMNS)
    // Every other column, and none of the four: not even as a null.
    expect(found!.workflow).toEqual(scope)
    expect(Object.keys(found!.workflow)).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(envVars|triggerCode|dependencies|deployConfig)$/),
      ]),
    )
  })

  it('lists a workflow with the columns a list shows, and nothing else of the row', async () => {
    const { data } = await h.adapter.listWorkflowsWithStatus('p-101')
    const sync = data.find((row) => row.id === 'wf-sync')!
    expect(Object.keys(sync).sort()).toEqual(
      [
        'id',
        'projectId',
        'workspaceId',
        'name',
        'description',
        'kind',
        'currentVersionId',
        'sharedBy',
        'sharedAt',
        'sharedByName',
        'createdAt',
        'updatedAt',
        'deployedVersion',
        'deployVersionId',
        'deployStatus',
        'recentRunStatuses',
        'lastRunStatus',
        'lastRunAt',
      ].sort(),
    )
  })

  it('reads a listed workflow’s live version and its number from one deploy', async () => {
    const row = (id: string, versionId: string, versionNumber: number, createdAt: string) => ({
      id,
      workflowId: 'wf-sync',
      versionId,
      versionNumber,
      connectionId: 'conn-list',
      serviceName: 'crm-sync',
      status: 'success',
      createdAt,
    })
    await h.db.insert(h.schema.connections).values({
      id: 'conn-list',
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      credentials: '{}',
      name: 'List account',
      createdAt: '2026-10-20T00:00:00.000Z',
      updatedAt: '2026-10-20T00:00:00.000Z',
    })
    await h.db.insert(h.schema.deployments).values([
      row('d-list-old', 'v-sync-1', 4, '2026-11-01T00:00:00.000Z'),
      row('d-list-new', 'v-sync-1', 7, '2026-11-02T00:00:00.000Z'),
      // Newest of all, but its account is gone: live nowhere.
      { ...row('d-list-gone', 'v-sync-1', 9, '2026-11-03T00:00:00.000Z'), connectionId: null },
    ])
    const { data } = await h.adapter.listWorkflowsWithStatus('p-101')
    // One row per workflow, whatever it has deployed.
    expect(data.filter((item) => item.id === 'wf-sync')).toHaveLength(1)
    expect(data.find((item) => item.id === 'wf-sync')).toMatchObject({
      deployStatus: 'success',
      deployedVersion: 7,
      deployVersionId: 'v-sync-1',
    })
  })

  it('reads the four columns by the workflow’s id', async () => {
    expect(await h.adapter.getWorkflowBuildColumns('wf-sync')).toEqual(BUILD_COLUMNS)
    expect(await h.adapter.getWorkflowBuildColumns('wf-enrich')).toEqual({
      envVars: null,
      triggerCode: null,
      dependencies: null,
      deployConfig: null,
    })
    expect(await h.adapter.getWorkflowBuildColumns('wf-nowhere')).toBeNull()
  })

  it('reads the file names of one folder, picked in SQL by the exact leading characters', async () => {
    const file = (workflowId: string, path: string) => ({
      id: `${workflowId}:${path}`,
      workflowId,
      path,
      source: '',
      hash: 'h',
      size: 0,
    })
    await h.adapter.upsertWorkflowFiles(
      [
        'handlers/queue/orders.ts',
        'handlers/fetch.ts',
        'handlers.ts',
        'lib/handlers/x.ts',
        'Handlers/y.ts',
        'handlersX/z.ts',
      ].map((path) => file('wf-sync', path)),
    )
    await h.adapter.upsertWorkflowFiles([file('wf-enrich', 'handlers/scheduled.ts')])
    const paths = await h.adapter.listWorkflowFilePathsUnder('wf-sync', 'handlers/')
    expect(paths).toEqual([{ path: 'handlers/fetch.ts' }, { path: 'handlers/queue/orders.ts' }])
    expect(await h.adapter.listWorkflowFilePathsUnder('wf-sync', 'steps/')).toEqual([])
  })
})
