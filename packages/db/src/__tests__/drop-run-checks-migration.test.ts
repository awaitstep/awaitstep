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

// Runs are no longer looked at on a schedule: the times kept for it go, with their indexes.

const TAG = 'drop_run_checks'
const AT = '2026-10-20T00:00:00.000Z'

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The migrations before the one this test is about, or through it. */
function folderUpTo(folder: string, including: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'awaitstep-migrations-'))
  temps.push(dir)
  cpSync(folder, dir, { recursive: true })
  const journalPath = join(dir, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  const index = journal.entries.findIndex((entry) => entry.tag.endsWith(`_${TAG}`))
  expect(index, `migration ${TAG} is in the journal`).toBeGreaterThan(0)
  journal.entries = journal.entries.slice(0, including ? index + 1 : index)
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

// Before ends were confirmed, a run that said it was over kept that mark for good.
const SAID = `UPDATE workflow_runs SET reported = 2`
const MARKS = `SELECT id, reported FROM workflow_runs ORDER BY id`
const LEFT = [
  { id: 'run-done', reported: 1 },
  { id: 'run-on', reported: 1 },
]
const GONE = /check/

describe('dropping run checks from an existing database', () => {
  it('takes their columns and indexes off runs, and leaves no end waiting to be confirmed, on sqlite', () => {
    const sqlite = new Database(':memory:')
    const db = drizzleSqlite(sqlite)
    migrateSqlite(db, { migrationsFolder: folderUpTo(SQLITE_FOLDER, false) })
    sqlite.exec(seed(false) + SAID)
    migrateSqlite(db, { migrationsFolder: folderUpTo(SQLITE_FOLDER, true) })
    expect(sqlite.prepare(MARKS).all()).toEqual(LEFT)
    const names = (sql: string) =>
      (sqlite.prepare(sql).all() as { name: string }[]).map((r) => r.name)
    expect(names(`PRAGMA table_info(workflow_runs)`).filter((n) => GONE.test(n))).toEqual([])
    expect(
      names(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'workflow_runs'`,
      ).filter((n) => GONE.test(n)),
    ).toEqual([])
  })

  it('takes their columns and indexes off runs, and leaves no end waiting to be confirmed, on pg', async () => {
    const client = new PGlite()
    const db = drizzlePg(client)
    await migratePg(db, { migrationsFolder: folderUpTo(PG_FOLDER, false) })
    await client.exec(seed(true) + SAID)
    await migratePg(db, { migrationsFolder: folderUpTo(PG_FOLDER, true) })
    expect((await client.query(MARKS)).rows).toEqual(LEFT)
    const names = async (sql: string) =>
      (await client.query<{ name: string }>(sql)).rows.map((r) => r.name)
    expect(
      (
        await names(
          `SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'workflow_runs'`,
        )
      ).filter((n) => GONE.test(n)),
    ).toEqual([])
    expect(
      (
        await names(`SELECT indexname AS name FROM pg_indexes WHERE tablename = 'workflow_runs'`)
      ).filter((n) => GONE.test(n)),
    ).toEqual([])
    await client.close()
  })
})
