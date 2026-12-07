import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrizzleDatabaseAdapter } from '../adapters/index.js'
import type { TokenCrypto } from '../crypto.js'
import type { VariablePlace } from '../types.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// A secret variable's value leaves the database only for a deploy's
// resolution. Every list, resolved view and write answer reads null in its
// place, so nothing that is about to be masked is ever decrypted.

const ORG: VariablePlace = { level: 'organization', organizationId: 'org-acme' }
const P101: VariablePlace = { level: 'project', organizationId: 'org-acme', projectId: 'p-101' }
const SALES: VariablePlace = {
  level: 'workspace',
  organizationId: 'org-acme',
  projectId: 'p-101',
  workspaceId: 'ws-sales',
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
] as const)('variable values on %s', (name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }
  let adapter: DrizzleDatabaseAdapter
  let decrypted: string[]

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    decrypted = []
    const tokenCrypto: TokenCrypto = {
      encrypt: async (plain) => `enc:${plain}`,
      decrypt: async (stored) => {
        decrypted.push(stored)
        if (!stored.startsWith('enc:')) throw new Error('not encrypted')
        return stored.slice(4)
      },
      digest: async (input) => input,
    }
    adapter = new DrizzleDatabaseAdapter(h.db, h.schema, {
      dialect: name === 'pg' ? 'pg' : 'sqlite',
      tokenCrypto,
    })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const variable = (
    id: string,
    place: VariablePlace,
    name: string,
    value: string,
    secret = false,
  ) => ({ id, place, createdBy: 'u-ama', name, value, isSecret: secret }) as const

  it('answers a secret as null from every list, resolved view and write, and never decrypts it', async () => {
    const created = [
      await adapter.createEnvVar(variable('v-org-s', ORG, 'ORG_SECRET', 's3cret-org', true)),
      await adapter.createEnvVar(variable('v-org', ORG, 'REGION', 'eu')),
      await adapter.createEnvVar(variable('v-p-s', P101, 'P_SECRET', 's3cret-project', true)),
      await adapter.createEnvVar(variable('v-p', P101, 'API_URL', 'https://101.test')),
      await adapter.createEnvVar(variable('v-ws-s', SALES, 'WS_SECRET', 's3cret-sales', true)),
      await adapter.createEnvVar(variable('v-ws', SALES, 'LOG_LEVEL', 'debug')),
    ]
    const listed = await adapter.createEnvVarWithReach(
      variable('v-reach-s', P101, 'REACH_SECRET', 's3cret-reach', true),
      ['ws-sales'],
    )
    const values = (rows: { name: string; value: string | null }[]) =>
      Object.fromEntries(rows.map((row) => [row.name, row.value]))

    expect(values(created.map((row) => row!))).toEqual({
      ORG_SECRET: null,
      REGION: 'eu',
      P_SECRET: null,
      API_URL: 'https://101.test',
      WS_SECRET: null,
      LOG_LEVEL: 'debug',
    })
    expect('row' in listed && listed.row.value).toBeNull()

    expect(values((await adapter.listEnvVarsByOrganization('org-acme')).data)).toEqual({
      ORG_SECRET: null,
      REGION: 'eu',
    })
    expect(values((await adapter.listEnvVarsByProject('org-acme', 'p-101')).data)).toEqual({
      P_SECRET: null,
      REACH_SECRET: null,
      API_URL: 'https://101.test',
    })
    expect(
      values((await adapter.listEnvVarsByWorkspace('org-acme', 'p-101', 'ws-sales')).data),
    ).toEqual({ WS_SECRET: null, LOG_LEVEL: 'debug' })
    expect(
      values(await adapter.listResolvedVariablesForProject('org-acme', 'p-101', 'u-ama')),
    ).toEqual({
      P_SECRET: null,
      REACH_SECRET: null,
      API_URL: 'https://101.test',
      ORG_SECRET: null,
      REGION: 'eu',
    })
    expect(
      values(await adapter.listResolvedVariablesForWorkspace('org-acme', 'p-101', 'ws-sales')),
    ).toEqual({
      WS_SECRET: null,
      LOG_LEVEL: 'debug',
      P_SECRET: null,
      REACH_SECRET: null,
      API_URL: 'https://101.test',
      ORG_SECRET: null,
      REGION: 'eu',
    })

    // A rename answers the row it wrote, the secret still unread.
    expect(await adapter.updateEnvVar('v-p-s', P101, { name: 'P_SECRET_2' })).toMatchObject({
      name: 'P_SECRET_2',
      isSecret: true,
      value: null,
    })
    expect(await adapter.updateEnvVar('v-p', P101, { name: 'API' })).toMatchObject({
      name: 'API',
      value: 'https://101.test',
    })

    // Only what is shown was ever decrypted.
    expect(decrypted.length).toBeGreaterThan(0)
    expect(decrypted.filter((stored) => stored.includes('s3cret'))).toEqual([])
    // The values are stored all the same.
    expect(await h.count('env_vars', "value like 'enc:s3cret%'")).toBe(4)
  })

  it('answers the new value when a secret is made readable with one', async () => {
    await adapter.createEnvVar(variable('v-s', ORG, 'TOKEN', 's3cret', true))
    const opened = await adapter.updateEnvVar('v-s', ORG, { isSecret: false, value: 'open' })
    expect(opened).toMatchObject({ isSecret: false, value: 'open' })
    const hidden = await adapter.updateEnvVar('v-s', ORG, { isSecret: true })
    expect(hidden).toMatchObject({ isSecret: true, value: null })
    expect(decrypted).toEqual(['enc:open'])
  })

  it('still reads a secret for a deploy’s resolution', async () => {
    await adapter.createEnvVar(variable('v-s', P101, 'TOKEN', 's3cret', true))
    const found = await adapter.findEnvVarsByNames('org-acme', ['TOKEN'], 'p-101', 'ws-sales')
    expect(found.map((row) => [row.name, row.value, row.isSecret])).toEqual([
      ['TOKEN', 's3cret', true],
    ])
  })

  it('names what a place cannot supply by the rule a deploy resolves with, reading no value', async () => {
    await adapter.createEnvVar(variable('v-org', ORG, 'REGION', 'eu'))
    await adapter.createEnvVar(variable('v-org-s', ORG, 'ORG_SECRET', 's3cret', true))
    await adapter.createEnvVar(variable('v-p', P101, 'API_URL', 'https://101.test'))
    await adapter.createEnvVar(variable('v-ws', SALES, 'WS_ONLY', 'sales'))
    // A project variable listed for one workspace only, and an org one listed for another project.
    await adapter.createEnvVarWithReach(variable('v-listed', P101, 'LISTED', 'x'), ['ws-sales'])
    await adapter.createEnvVarWithReach(variable('v-202', ORG, 'ONLY_202', 'y'), ['p-202'])
    decrypted.length = 0
    const names = [
      'ZETA',
      'WS_ONLY',
      'ORG_SECRET',
      'LISTED',
      'API_URL',
      'ONLY_202',
      'REGION',
      'ALPHA',
    ]

    const check = async (projectId?: string, workspaceId?: string) => {
      const missing = await adapter.missingEnvVarNames('org-acme', names, projectId, workspaceId)
      // The same answer as resolving them and seeing what did not come back.
      const found = await adapter.findEnvVarsByNames('org-acme', names, projectId, workspaceId)
      const supplied = new Set(found.map((row) => row.name))
      expect(missing).toEqual(names.filter((n) => !supplied.has(n)))
      return missing
    }
    // Without a workspace: only what every workspace of the project would get. In the order asked.
    expect(await check('p-101')).toEqual(['ZETA', 'WS_ONLY', 'LISTED', 'ONLY_202', 'ALPHA'])
    expect(await check('p-101', 'ws-sales')).toEqual(['ZETA', 'ONLY_202', 'ALPHA'])
    expect(await check('p-202')).toEqual(['ZETA', 'WS_ONLY', 'LISTED', 'API_URL', 'ALPHA'])
    expect(await check()).toEqual(['ZETA', 'WS_ONLY', 'LISTED', 'API_URL', 'ONLY_202', 'ALPHA'])
    expect(await adapter.missingEnvVarNames('org-globex', ['REGION'], 'p-g')).toEqual(['REGION'])
    expect(await adapter.missingEnvVarNames('org-acme', [], 'p-101')).toEqual([])
  })

  it('reads no value to name what is missing', async () => {
    await adapter.createEnvVar(variable('v-org-s', ORG, 'ORG_SECRET', 's3cret', true))
    expect(await adapter.missingEnvVarNames('org-acme', ['ORG_SECRET', 'NOPE'], 'p-101')).toEqual([
      'NOPE',
    ])
    expect(decrypted).toEqual([])
  })

  it('answers the fields and the places in one write, the secret unread', async () => {
    await adapter.createEnvVarWithReach(variable('v-r', P101, 'TOKEN', 's3cret', true), [
      'ws-sales',
    ])
    const written = await adapter.updateEnvVarWithReach('v-r', P101, { name: 'TOKEN_2' }, [
      'ws-ops',
    ])
    expect('row' in written && written.row).toMatchObject({ name: 'TOKEN_2', value: null })
    expect(decrypted).toEqual([])
  })
})
