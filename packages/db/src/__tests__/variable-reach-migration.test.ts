import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { pgBefore, sqliteBefore } from './fixtures/migration-db.js'

// Variable reach: variables that existed before it keep applying to every
// workspace and project (`all_places` defaults to on), so no deploy loses a value.

const TAG = 'variable_reach'

const now = '2026-11-01T00:00:00.000Z'

function seed(sqlite: boolean): string {
  const ts = `'${now}'${sqlite ? '' : '::timestamp'}`
  return `
  INSERT INTO organization (id, name, slug${sqlite ? ', createdAt' : ''}) VALUES ('org-1', 'Acme', 'acme'${sqlite ? `, '${now}'` : ''});
  INSERT INTO projects (id, organization_id, name, slug, created_at, updated_at) VALUES ('p-1', 'org-1', 'One', 'one', ${ts}, ${ts});
  INSERT INTO env_vars (id, organization_id, project_id, created_by, name, value, created_at, updated_at) VALUES
    ('v-org', 'org-1', NULL, 'u-1', 'REGION', 'eu', ${ts}, ${ts}),
    ('v-proj', 'org-1', 'p-1', 'u-1', 'API_URL', 'u', ${ts}, ${ts});
`
}

const SELECT = 'SELECT id, all_places FROM env_vars ORDER BY id'
const flat = (rows: { id: string; all_places: unknown }[]) =>
  rows.map((r) => [r.id, r.all_places === true || r.all_places === 1])

describe('variable reach migration', () => {
  it('keeps existing variables applying everywhere (sqlite)', () => {
    const { sqlite, migrateRest } = sqliteBefore(TAG, { foreignKeys: true })
    sqlite.exec(seed(true))

    migrateRest()

    expect(flat(sqlite.prepare(SELECT).all() as { id: string; all_places: unknown }[])).toEqual([
      ['v-org', true],
      ['v-proj', true],
    ])
    expect(sqlite.prepare('SELECT count(*) AS n FROM env_var_workspaces').get()).toEqual({ n: 0 })
  })

  it('keeps existing variables applying everywhere (pg)', async () => {
    const { client, migrateRest } = await pgBefore(TAG)
    await client.exec(seed(false))

    await migrateRest()

    expect(flat((await client.query<{ id: string; all_places: unknown }>(SELECT)).rows)).toEqual([
      ['v-org', true],
      ['v-proj', true],
    ])
  })
})
