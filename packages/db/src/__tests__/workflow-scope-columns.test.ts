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
})
