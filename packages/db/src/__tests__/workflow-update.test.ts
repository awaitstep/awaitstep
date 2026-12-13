import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const REGION = [{ name: 'REGION', value: 'eu', isSecret: false }]

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('updating a workflow on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('writes every field and answers the row in one statement', async () => {
    if (h.queries) h.queries.length = 0
    const updated = await h.adapter.updateWorkflow('wf-enrich', {
      name: 'Renamed',
      envVarList: REGION,
    })
    expect(updated).toMatchObject({
      id: 'wf-enrich',
      name: 'Renamed',
      envVars: JSON.stringify(REGION),
    })
    if (h.queries) expect(h.queries).toHaveLength(1)
  })

  it('answers null for a workflow that is not there', async () => {
    expect(await h.adapter.updateWorkflow('wf-none', { name: 'x' })).toBeNull()
  })

  it('writes while the variables are still the ones read, none stored included', async () => {
    const first = await h.adapter.updateWorkflow(
      'wf-enrich',
      { envVarList: REGION },
      { storedEnvVars: null },
    )
    expect(first?.envVars).toBe(JSON.stringify(REGION))
    const second = await h.adapter.updateWorkflow(
      'wf-enrich',
      { envVarList: [] },
      { storedEnvVars: first!.envVars },
    )
    expect(second?.envVars).toBe('[]')
  })

  it('of two saves that read the same variables, the second writes nothing at all', async () => {
    const read = { storedEnvVars: null }
    await h.adapter.updateWorkflow('wf-enrich', { envVarList: REGION }, read)
    const late = await h.adapter.updateWorkflow(
      'wf-enrich',
      { name: 'Late', envVarList: [{ name: 'REGION', value: 'us', isSecret: false }] },
      read,
    )
    expect(late).toBeNull()
    expect(await h.adapter.getWorkflowById('wf-enrich')).toMatchObject({
      name: 'Lead enrichment',
      envVars: JSON.stringify(REGION),
    })
  })
})
