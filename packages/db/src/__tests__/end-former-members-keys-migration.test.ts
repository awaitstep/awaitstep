import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { pgBefore, sqliteBefore } from './fixtures/migration-db.js'

// Keys of people who left an organization were refused only while they were
// gone. The migration ends them; members' keys and earlier revokes stand.

const TAG = 'end_former_members_keys'
const AT = '2026-10-20T00:00:00.000Z'

const seed = (pg: boolean) => `
  INSERT INTO "user" (id, name, email, ${pg ? 'email_verified, created_at, updated_at' : '"emailVerified", "createdAt", "updatedAt"'}) VALUES
    ('u-ama', 'Ama Mensah', 'ama@acme.test', ${pg ? 'true' : '1'}, '${AT}', '${AT}'),
    ('u-ben', 'Ben Okoro', 'ben@acme.test', ${pg ? 'true' : '1'}, '${AT}', '${AT}');
  INSERT INTO organization (id, name, slug, ${pg ? 'created_at' : '"createdAt"'}) VALUES
    ('org-1', 'Acme', 'acme', '${AT}'), ('org-2', 'Globex', 'globex', '${AT}');
  INSERT INTO member (id, ${pg ? 'user_id, organization_id, role, created_at' : '"userId", "organizationId", role, "createdAt"'}) VALUES
    ('m-1', 'u-ama', 'org-1', 'owner', '${AT}'), ('m-2', 'u-ben', 'org-2', 'owner', '${AT}');
  INSERT INTO api_keys (id, organization_id, level, created_by, name, key_hash, key_prefix, scopes, created_at, revoked_at) VALUES
    ('k-member', 'org-1', 'organization', 'u-ama', 'k', 'h1', 'ask_', '[]', '${AT}', NULL),
    ('k-left', 'org-1', 'organization', 'u-ben', 'k', 'h2', 'ask_', '[]', '${AT}', NULL),
    ('k-revoked', 'org-1', 'organization', 'u-ben', 'k', 'h3', 'ask_', '[]', '${AT}', '${AT}');
`

const READ = `SELECT id, CASE WHEN revoked_at IS NULL THEN 'live' WHEN revoked_at > '2026-10-21' THEN 'ended now' ELSE 'ended before' END AS state FROM api_keys ORDER BY id`
const EXPECTED = [
  { id: 'k-left', state: 'ended now' },
  { id: 'k-member', state: 'live' },
  { id: 'k-revoked', state: 'ended before' },
]

describe('ending the keys of people who left', () => {
  it('ends only the live keys of people no longer in the organization, on sqlite', () => {
    const { sqlite, migrateRest } = sqliteBefore(TAG)
    sqlite.exec(seed(false))
    migrateRest()
    expect(sqlite.prepare(READ).all()).toEqual(EXPECTED)
  })

  it('ends only the live keys of people no longer in the organization, on pg', async () => {
    const { client, migrateRest } = await pgBefore(TAG)
    await client.exec(seed(true))
    await migrateRest()
    expect((await client.query(READ)).rows).toEqual(EXPECTED)
    await client.close()
  })
})
