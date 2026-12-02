import { describe, it, expect, afterEach, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3'
import { migrate as migrateSqlite } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { migrate as migratePg } from 'drizzle-orm/pglite/migrator'
import { PG_FOLDER, SQLITE_FOLDER } from './fixtures/workspaces-db.js'

// Runs recorded before due checks are still looked at, by the index made for it.

const TAG = 'run_checks'
const AT = '2026-10-20T00:00:00.000Z'
const INDEX = 'idx_workflow_runs_check'

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function folderBefore(folder: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'awaitstep-migrations-'))
  temps.push(dir)
  cpSync(folder, dir, { recursive: true })
  const journalPath = join(dir, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  const index = journal.entries.findIndex((entry) => entry.tag.endsWith(`_${TAG}`))
  expect(index, `migration ${TAG} is in the journal`).toBeGreaterThan(0)
  journal.entries = journal.entries.slice(0, index)
  writeFileSync(journalPath, JSON.stringify(journal))
  return dir
}

const seed = (pg: boolean) => `
  INSERT INTO "user" (id, name, email, ${pg ? 'email_verified, created_at, updated_at' : '"emailVerified", "createdAt", "updatedAt"'}) VALUES
    ('u-ama', 'Ama Mensah', 'ama@acme.test', ${pg ? 'true' : '1'}, '${AT}', '${AT}');
  INSERT INTO organization (id, name, slug, ${pg ? 'created_at' : '"createdAt"'}) VALUES ('org-1', 'Acme', 'acme', '${AT}');
  INSERT INTO projects (id, organization_id, name, slug, created_at, updated_at) VALUES ('p-1', 'org-1', 'P', 'p', '${AT}', '${AT}');
  INSERT INTO workspaces (id, project_id, name, slug, created_at, updated_at) VALUES ('ws-1', 'p-1', 'Sales', 'sales', '${AT}', '${AT}');
  INSERT INTO workflows (id, project_id, workspace_id, name, created_by, created_at, updated_at) VALUES ('wf-1', 'p-1', 'ws-1', 'Lead enrichment', 'u-ama', '${AT}', '${AT}');
  INSERT INTO workflow_runs (id, workflow_id, instance_id, status, created_at, updated_at) VALUES
    ('run-done', 'wf-1', 'i-1', 'complete', '${AT}', '${AT}'),
    ('run-on', 'wf-1', 'i-2', 'running', '${AT}', '${AT}');
`

const DUE = `SELECT id FROM workflow_runs WHERE check_at is not null AND check_at <= '2026-12-01T00:00:00.000Z' AND status not in ('complete', 'errored', 'terminated') ORDER BY check_at LIMIT 10`

describe('run checks on an existing database', () => {
  it('makes active runs due and leaves ended ones, on sqlite, through its index', () => {
    const sqlite = new Database(':memory:')
    const db = drizzleSqlite(sqlite)
    migrateSqlite(db, { migrationsFolder: folderBefore(SQLITE_FOLDER) })
    sqlite.exec(seed(false))
    migrateSqlite(db, { migrationsFolder: SQLITE_FOLDER })
    expect(sqlite.prepare(DUE).all()).toEqual([{ id: 'run-on' }])
    expect(
      sqlite.prepare(`SELECT check_at AS at FROM workflow_runs WHERE id = 'run-done'`).get(),
    ).toEqual({ at: null })
    const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${DUE}`).all() as { detail: string }[]
    expect(plan.map((p) => p.detail).join('\n')).toContain(INDEX)
  })

  it('makes active runs due and leaves ended ones, on pg', async () => {
    const client = new PGlite()
    const db = drizzlePg(client)
    await migratePg(db, { migrationsFolder: folderBefore(PG_FOLDER) })
    await client.exec(seed(true))
    await migratePg(db, { migrationsFolder: PG_FOLDER })
    expect((await client.query(DUE)).rows).toEqual([{ id: 'run-on' }])
    // Two rows would be read whole whatever is indexed: ask only whether it can be used.
    await client.exec('SET enable_seqscan = off')
    const plan = await client.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${DUE}`)
    expect(plan.rows.map((r) => r['QUERY PLAN']).join('\n')).toContain(INDEX)
    await client.close()
  })
})
