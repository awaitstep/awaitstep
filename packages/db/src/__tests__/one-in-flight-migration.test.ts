import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { pgBefore, sqliteBefore } from './fixtures/migration-db.js'

// The one-in-flight index: an existing database that let two deploys run side
// by side migrates by keeping the newest in-flight row and settling the others
// as interrupted, then creating the partial unique index.

const TAG = 'one_in_flight_deployment'
const AT = '2026-10-20T00:00:00.000Z'

const seed = (pg: boolean) => `
  INSERT INTO "user" (id, name, email, ${pg ? 'email_verified, created_at, updated_at' : '"emailVerified", "createdAt", "updatedAt"'}) VALUES
    ('u-ama', 'Ama Mensah', 'ama@acme.test', ${pg ? 'true' : '1'}, '${AT}', '${AT}');
  INSERT INTO organization (id, name, slug, ${pg ? 'created_at' : '"createdAt"'}) VALUES ('org-1', 'Acme', 'acme', '${AT}');
  INSERT INTO projects (id, organization_id, name, slug, created_at, updated_at) VALUES ('p-1', 'org-1', 'P', 'p', '${AT}', '${AT}');
  INSERT INTO workspaces (id, project_id, name, slug, created_at, updated_at) VALUES ('ws-1', 'p-1', 'Sales', 'sales', '${AT}', '${AT}');
  INSERT INTO workflows (id, project_id, workspace_id, name, created_by, created_at, updated_at) VALUES ('wf-1', 'p-1', 'ws-1', 'Lead enrichment', 'u-ama', '${AT}', '${AT}');
  INSERT INTO deployments (id, workflow_id, service_name, status, started_at, created_at) VALUES
    ('d-old', 'wf-1', '', 'deploying', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'),
    ('d-newer', 'wf-1', '', 'uploading', '2026-10-02T00:00:00.000Z', '2026-10-02T00:00:00.000Z'),
    ('d-orphan', 'wf-1', '', 'deploying', NULL, '2026-09-01T00:00:00.000Z');
`

const MARKS = `SELECT id, status FROM deployments ORDER BY id`
const KEPT = [
  { id: 'd-newer', status: 'uploading' },
  { id: 'd-old', status: 'failed' },
  { id: 'd-orphan', status: 'failed' },
]

describe('migrating an existing database to one deploy at a time', () => {
  it('keeps the newest in-flight row and settles the others as interrupted, on sqlite', () => {
    const { sqlite, migrateThrough } = sqliteBefore(TAG)
    sqlite.exec(seed(false))
    migrateThrough()
    expect(sqlite.prepare(MARKS).all()).toEqual(KEPT)
    const index = sqlite
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'uq_deployments_workflow_in_flight'`,
      )
      .all()
    expect(index).toHaveLength(1)
  })

  it('keeps the newest in-flight row and settles the others as interrupted, on pg', async () => {
    const { client, migrateThrough } = await pgBefore(TAG)
    await client.exec(seed(true))
    await migrateThrough()
    expect((await client.query(MARKS)).rows).toEqual(KEPT)
    const index = await client.query(
      `SELECT indexname AS name FROM pg_indexes WHERE indexname = 'uq_deployments_workflow_in_flight'`,
    )
    expect(index.rows).toHaveLength(1)
    await client.close()
  })
})
