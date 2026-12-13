import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { pgBefore, sqliteBefore } from './fixtures/migration-db.js'

// The key-levels migration (B3) turns every key's coarse scopes into the
// grid they amounted to at its level, so keys minted before it keep
// working. It is run against a database at the previous migration, seeded
// with one key per scope combination, and the rows checked afterwards. No old
// key gains `members:read`: the people lists were closed to keys before B3.

const TAG = 'key_levels'

const now = '2026-10-29T00:00:00.000Z'

const keys: [string, 'org' | 'project', string][] = [
  ['k-org-read', 'org', '["read"]'],
  ['k-org-write', 'org', '["read","write","deploy"]'],
  ['k-p-read', 'project', '["read"]'],
  ['k-p-write', 'project', '["read","write"]'],
  ['k-p-deploy', 'project', '["read","deploy"]'],
  ['k-p-full', 'project', '["read","write","deploy"]'],
]

function keyRows(quote: (s: string) => string): string {
  return keys
    .map(
      ([id, level, scopes]) =>
        `(${quote(id)}, ${level === 'org' ? "'org-1'" : 'NULL'}, ${level === 'project' ? "'p-1'" : 'NULL'}, 'u-1', ${quote(id)}, ${quote(`hash-${id}`)}, 'ask_xxxx', '${scopes}', '${now}')`,
    )
    .join(',\n    ')
}

const q = (s: string) => `'${s}'`

const sqliteSeed = `
  INSERT INTO organization (id, name, slug, createdAt) VALUES ('org-1', 'Acme', 'acme', '${now}');
  INSERT INTO projects (id, organization_id, name, slug, created_at, updated_at) VALUES ('p-1', 'org-1', 'One', 'one', '${now}', '${now}');
  INSERT INTO api_keys (id, organization_id, project_id, created_by, name, key_hash, key_prefix, scopes, created_at) VALUES
    ${keyRows(q)};
`

const pgSeed = `
  INSERT INTO organization (id, name, slug) VALUES ('org-1', 'Acme', 'acme');
  INSERT INTO projects (id, organization_id, name, slug) VALUES ('p-1', 'org-1', 'One', 'one');
  INSERT INTO api_keys (id, organization_id, project_id, created_by, name, key_hash, key_prefix, scopes, created_at) VALUES
    ${keyRows(q)};
`

const EXPECTED: Record<string, unknown> = {
  'k-org-read': { projects: ['read'], connections: ['read'], resources: ['read'] },
  'k-org-write': {
    projects: ['read', 'write', 'delete'],
    connections: ['read', 'write', 'delete'],
    resources: ['read', 'write', 'delete'],
  },
  'k-p-read': {
    workspaces: ['read'],
    workflows: ['read'],
    runs: ['read'],
    variables: ['read'],
  },
  'k-p-write': {
    workspaces: ['read', 'write', 'delete'],
    workflows: ['read', 'write', 'delete'],
    runs: ['read'],
    variables: ['read', 'write', 'delete'],
  },
  'k-p-deploy': {
    workspaces: ['read'],
    workflows: ['read', 'deploy', 'run'],
    runs: ['read'],
    variables: ['read'],
  },
  'k-p-full': {
    workspaces: ['read', 'write', 'delete'],
    workflows: ['read', 'write', 'delete', 'deploy', 'run'],
    runs: ['read'],
    variables: ['read', 'write', 'delete'],
  },
}

const EXPECTED_LEVEL: Record<string, string> = {
  'k-org-read': 'organization',
  'k-org-write': 'organization',
  'k-p-read': 'project',
  'k-p-write': 'project',
  'k-p-deploy': 'project',
  'k-p-full': 'project',
}

const EXPECTED_PROJECT_SCOPES = [
  ['k-p-deploy', 'p-1'],
  ['k-p-full', 'p-1'],
  ['k-p-read', 'p-1'],
  ['k-p-write', 'p-1'],
]

function check(
  rows: { id: string; permissions: string; level: string; organization_id: string }[],
  projectScopes: { key_id: string; project_id: string }[],
  workspaceScopes: unknown[],
) {
  // The B3 grid is intact after the multi-scope migrations.
  expect(Object.fromEntries(rows.map((r) => [r.id, JSON.parse(r.permissions)]))).toEqual(EXPECTED)
  // The multi-scope migration read each key's level off its old columns and
  // denormalised its organization onto the row.
  expect(Object.fromEntries(rows.map((r) => [r.id, r.level]))).toEqual(EXPECTED_LEVEL)
  expect(rows.every((r) => r.organization_id === 'org-1')).toBe(true)
  // Each project key gained one project scope row; org keys none; and no key
  // gained a workspace scope (there were no workspace keys before B3).
  expect(projectScopes.map((r) => [r.key_id, r.project_id]).sort()).toEqual(EXPECTED_PROJECT_SCOPES)
  expect(workspaceScopes).toHaveLength(0)
}

describe('key-levels migration (sqlite)', () => {
  it('turns each key’s scopes into the grid it amounted to', () => {
    const { sqlite, migrateRest } = sqliteBefore(TAG, { foreignKeys: true })
    sqlite.exec(sqliteSeed)

    migrateRest()

    check(
      sqlite
        .prepare('SELECT id, permissions, level, organization_id FROM api_keys ORDER BY id')
        .all() as {
        id: string
        permissions: string
        level: string
        organization_id: string
      }[],
      sqlite.prepare('SELECT key_id, project_id FROM api_key_projects').all() as {
        key_id: string
        project_id: string
      }[],
      sqlite.prepare('SELECT key_id FROM api_key_workspaces').all(),
    )
  })
})

describe('key-levels migration (pg)', () => {
  it('turns each key’s scopes into the grid it amounted to', async () => {
    const { client, migrateRest } = await pgBefore(TAG)
    await client.exec(pgSeed)

    await migrateRest()

    const result = await client.query<{
      id: string
      permissions: string
      level: string
      organization_id: string
    }>('SELECT id, permissions, level, organization_id FROM api_keys ORDER BY id')
    const projectScopes = await client.query<{ key_id: string; project_id: string }>(
      'SELECT key_id, project_id FROM api_key_projects',
    )
    const workspaceScopes = await client.query('SELECT key_id FROM api_key_workspaces')
    check(result.rows, projectScopes.rows, workspaceScopes.rows)
  })
})
