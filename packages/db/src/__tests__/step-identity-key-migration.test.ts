import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { pgBefore, sqliteBefore } from './fixtures/migration-db.js'

// A step's key becomes its place in its run. An existing database keeps every step it holds, each still
// named by the id its pages use, and a run that goes still takes its steps with it.

const TAG = 'step_identity_key'
const AT = '2026-10-20T00:00:00.000Z'

const seed = (pg: boolean) => `
  INSERT INTO "user" (id, name, email, ${pg ? 'email_verified, created_at, updated_at' : '"emailVerified", "createdAt", "updatedAt"'}) VALUES
    ('u-ama', 'Ama Mensah', 'ama@acme.test', ${pg ? 'true' : '1'}, '${AT}', '${AT}');
  INSERT INTO organization (id, name, slug, ${pg ? 'created_at' : '"createdAt"'}) VALUES ('org-1', 'Acme', 'acme', '${AT}');
  INSERT INTO projects (id, organization_id, name, slug, created_at, updated_at) VALUES ('p-1', 'org-1', 'P', 'p', '${AT}', '${AT}');
  INSERT INTO workspaces (id, project_id, name, slug, created_at, updated_at) VALUES ('ws-1', 'p-1', 'Sales', 'sales', '${AT}', '${AT}');
  INSERT INTO workflows (id, project_id, workspace_id, name, created_by, created_at, updated_at) VALUES ('wf-1', 'p-1', 'ws-1', 'Lead enrichment', 'u-ama', '${AT}', '${AT}');
  INSERT INTO workflow_runs (id, workflow_id, instance_id, status, created_at, updated_at) VALUES
    ('run-1', 'wf-1', 'i-1', 'complete', '${AT}', '${AT}'),
    ('run-2', 'wf-1', 'i-2', 'running', '${AT}', '${AT}');
  INSERT INTO workflow_run_steps (id, run_id, step_name, kind, step_index, status, output, rev, created_at, updated_at) VALUES
    ('s-1', 'run-1', 'fetch', 'do', 1, 'complete', '{"n":1}', 2, '${AT}', '${AT}'),
    ('s-2', 'run-1', 'fetch', 'do', 2, 'complete', null, 2, '${AT}', '${AT}'),
    ('s-3', 'run-2', 'fetch', 'do', 1, 'running', null, 1, '${AT}', '${AT}');
`
const STEPS = `SELECT id, run_id, step_name, step_index, status, output, rev FROM workflow_run_steps ORDER BY id`
const KEPT = [
  { id: 's-1', run_id: 'run-1', step_name: 'fetch', step_index: 1, status: 'complete', output: '{"n":1}', rev: 2 }, // prettier-ignore
  { id: 's-2', run_id: 'run-1', step_name: 'fetch', step_index: 2, status: 'complete', output: null, rev: 2 }, // prettier-ignore
  { id: 's-3', run_id: 'run-2', step_name: 'fetch', step_index: 1, status: 'running', output: null, rev: 1 }, // prettier-ignore
]
const SAME_PLACE = `INSERT INTO workflow_run_steps (id, run_id, step_name, kind, step_index, status, rev, created_at, updated_at)
  VALUES ('s-other', 'run-1', 'fetch', 'do', 1, 'running', 3, '${AT}', '${AT}')`

describe('the step key on sqlite', () => {
  // Foreign keys on, as D1 runs every migration: the rebuild's own PRAGMA does nothing there.
  it('keeps every step of an existing database, and its one index', () => {
    const { sqlite, migrateRest } = sqliteBefore(TAG, { foreignKeys: true })
    sqlite.exec(seed(false))
    migrateRest()

    expect(sqlite.prepare(STEPS).all()).toEqual(KEPT)
    expect(sqlite.prepare('SELECT count(*) AS n FROM workflow_runs').get()).toEqual({ n: 2 })
    const indexes = sqlite
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'workflow_run_steps'`,
      ) // prettier-ignore
      .all() as { name: string }[]
    expect(indexes).toHaveLength(1)
  })

  it('still holds one step to a place in a run, and lets a run take its steps with it', () => {
    const { sqlite, migrateRest } = sqliteBefore(TAG, { foreignKeys: true })
    sqlite.exec(seed(false))
    migrateRest()
    sqlite.pragma('foreign_keys = ON')

    expect(() => sqlite.exec(SAME_PLACE)).toThrow(/UNIQUE|PRIMARY/i)
    sqlite.exec(`DELETE FROM workflow_runs WHERE id = 'run-1'`)
    expect(sqlite.prepare('SELECT id FROM workflow_run_steps').all()).toEqual([{ id: 's-3' }])
  })
})

describe('the step key on pg', () => {
  it('keeps every step of an existing database, one to a place, under one index', async () => {
    const { client, migrateRest } = await pgBefore(TAG)
    await client.exec(seed(true))
    await migrateRest()

    expect((await client.query(STEPS)).rows).toEqual(KEPT)
    const { rows } = await client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'workflow_run_steps'`,
    )
    expect(rows).toHaveLength(1)
    await expect(client.exec(SAME_PLACE)).rejects.toThrow(/duplicate key/i)
    await client.exec(`DELETE FROM workflow_runs WHERE id = 'run-1'`)
    expect((await client.query('SELECT id FROM workflow_run_steps')).rows).toEqual([{ id: 's-3' }])
    await client.close()
  })
})
