import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrizzleDatabaseAdapter } from '../adapters/index.js'
import type { TokenCrypto } from '../crypto.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const FIRST = 'postgres://app:first-pw@db.example.com:5432/shop'
const SECOND = 'postgres://app:second-pw@replica.example.com:5432/shop'

const crypto: TokenCrypto = {
  encrypt: async (text) => `enc:${Buffer.from(text).toString('base64')}`,
  decrypt: async (text) => {
    if (!text.startsWith('enc:')) throw new Error('not encrypted')
    return Buffer.from(text.slice(4), 'base64').toString()
  },
  digest: async (text) => text,
}

describe.each([
  ['sqlite', sqliteHarness, 'sqlite'],
  ['pg', pgHarness, 'pg'],
  ['d1', d1Harness, 'sqlite'],
] as const)('test databases on %s', (_name, makeHarness, dialect) => {
  let h: Harness & { dispose?: () => Promise<void> }
  let adapter: DrizzleDatabaseAdapter

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    adapter = new DrizzleDatabaseAdapter(h.db, h.schema, { dialect, tokenCrypto: crypto })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  function set(binding: string, connection: string) {
    return adapter.setTestDatabase({
      workflowId: 'wf-enrich',
      binding,
      connection,
      updatedBy: 'u-ama',
    })
  }

  it('keeps one per binding, encrypted, and replaces it', async () => {
    await set('HYPERDRIVE', FIRST)
    await set('HYPERDRIVE', SECOND)
    await set('ANALYTICS', FIRST)

    expect(await adapter.listTestDatabaseNames('wf-enrich')).toEqual(['ANALYTICS', 'HYPERDRIVE'])
    expect(await adapter.getTestDatabases('wf-enrich')).toEqual({
      ANALYTICS: FIRST,
      HYPERDRIVE: SECOND,
    })
    const stored = await h.db.select().from(h.schema.workflowTestDatabases)
    expect(JSON.stringify(stored)).not.toMatch(/-pw|example\.com/)
  })

  it('removes only the binding asked for, of that workflow', async () => {
    await set('HYPERDRIVE', FIRST)
    await set('ANALYTICS', FIRST)

    expect(await adapter.removeTestDatabase('another-workflow', 'HYPERDRIVE')).toBe(false)
    expect(await adapter.removeTestDatabase('wf-enrich', 'HYPERDRIVE')).toBe(true)
    expect(await adapter.removeTestDatabase('wf-enrich', 'HYPERDRIVE')).toBe(false)
    expect(await adapter.listTestDatabaseNames('wf-enrich')).toEqual(['ANALYTICS'])
    expect(await adapter.getTestDatabases('another-workflow')).toEqual({})
  })

  it('goes with its workflow', async () => {
    await set('HYPERDRIVE', FIRST)
    await adapter.deleteWorkflow('wf-enrich')
    expect(await h.db.select().from(h.schema.workflowTestDatabases)).toEqual([])
  })
})
