import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, inject } from 'vitest'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import type { Logger } from 'drizzle-orm'
import { Miniflare } from 'miniflare'
import { createD1DrizzleDb } from '../../d1.js'
import { DrizzleDatabaseAdapter } from '../../adapters/index.js'
import * as sqliteSchema from '../../schema/sqlite/index.js'
import * as pgSchema from '../../schema/pg/index.js'
import { PG_FOLDER, SQLITE_FOLDER } from './migration-folders.js'
import type {} from './migrated-databases.js'

// A database on either dialect, copied from one that went through the real migrations
// (migrated-databases.ts), seeded with the
// dashboard's sample org: the suites that lean on each dialect's SQL share it.
export { PG_FOLDER, SQLITE_FOLDER }

export const T0 = '2026-10-20T00:00:00.000Z'
export const NOW = new Date('2026-10-28T12:00:00.000Z')
export const RECENT = '2026-10-28T06:00:00.000Z'
export const OLD = '2026-10-01T00:00:00.000Z'

export interface Harness {
  adapter: DrizzleDatabaseAdapter
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: any
  count(table: string, where?: string): Promise<number>
  /** Every statement run, in order: on Postgres only. */
  queries?: string[]
}

/** A harness that counts every statement it runs: SQLite and Postgres, not D1. */
export interface CountedHarness extends Harness {
  statements: { n: number }
}

function countingLogger(statements: { n: number }, queries?: string[]): Logger {
  return {
    logQuery(query) {
      statements.n += 1
      queries?.push(query)
    },
  }
}

// Read once per test file; every harness starts from its own copy.
let sqliteFile: Buffer | undefined
let pgDump: Blob | undefined

// Each PGlite holds a whole Postgres in memory, and tests finish faster than the garbage
// collector notices, so a test's databases are closed when it ends.
const openPg: PGlite[] = []
afterEach(async () => {
  await Promise.all(openPg.splice(0).map((client) => client.closed || client.close()))
})

export async function sqliteHarness(): Promise<CountedHarness> {
  sqliteFile ??= readFileSync(inject('migrated').sqlite)
  const sqlite = new Database(sqliteFile)
  sqlite.pragma('foreign_keys = ON')
  const statements = { n: 0 }
  const db = drizzleSqlite(sqlite, { schema: sqliteSchema, logger: countingLogger(statements) })
  return {
    statements,
    adapter: new DrizzleDatabaseAdapter(db, sqliteSchema, { dialect: 'sqlite' }),
    db,
    schema: sqliteSchema,
    count: async (table, where = '1=1') =>
      (sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number })
        .n,
  }
}

export async function pgHarness(): Promise<CountedHarness> {
  pgDump ??= new Blob([readFileSync(inject('migrated').pg)])
  const client = new PGlite({ loadDataDir: pgDump })
  openPg.push(client)
  const queries: string[] = []
  const statements = { n: 0 }
  const db = drizzlePg(client, { schema: pgSchema, logger: countingLogger(statements, queries) })
  return {
    queries,
    statements,
    adapter: new DrizzleDatabaseAdapter(db, pgSchema, { dialect: 'pg' }),
    db,
    schema: pgSchema,
    count: async (table, where = '1=1') => {
      const result = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM ${table} WHERE ${where}`,
      )
      return Number(result.rows[0]!.n)
    },
  }
}

/**
 * A real D1 (workerd through Miniflare), migrated: the one driver with D1's
 * limits — at most 100 bound parameters per statement, `batch` for units.
 */
export async function d1Harness(): Promise<Harness & { dispose(): Promise<void> }> {
  const { d1, copies } = inject('migrated')
  const dir = mkdtempSync(join(copies, 'd1-'))
  cpSync(d1, dir, { recursive: true })
  const mf = new Miniflare({
    modules: true,
    script: 'export default {}',
    d1Databases: ['DB'],
    d1Persist: dir,
  })
  const binding = await mf.getD1Database('DB')
  const db = createD1DrizzleDb(binding)
  return {
    adapter: new DrizzleDatabaseAdapter(db, sqliteSchema, { dialect: 'sqlite' }),
    db,
    schema: sqliteSchema,
    count: async (table, where = '1=1') =>
      (
        (await binding.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).first()) as {
          n: number
        }
      ).n,
    dispose: async () => {
      await mf.dispose()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

// Two orgs. Ama owns Acme and is a member of Globex; Ben is Acme's admin;
// Cleo is in Globex only. Acme has two projects; Project 101 has Sales (with
// four items and some runs) and Ops (empty). Project 202 has Default only.
export async function seed(h: Harness) {
  const s = h.schema
  const at = { createdAt: T0, updatedAt: T0 }
  await h.db.insert(s.user).values([
    { id: 'u-ama', name: 'Ama Mensah', email: 'ama@acme.test', emailVerified: true, ...at },
    { id: 'u-ben', name: 'Ben Okoro', email: 'ben@acme.test', emailVerified: true, ...at },
    { id: 'u-cleo', name: 'Cleo Park', email: 'cleo@globex.test', emailVerified: true, ...at },
  ])
  await h.db.insert(s.organization).values([
    { id: 'org-acme', name: 'Acme', slug: 'acme', createdAt: T0 },
    { id: 'org-globex', name: 'Globex', slug: 'globex', createdAt: T0 },
  ])
  await h.db.insert(s.member).values([
    { id: 'm-1', userId: 'u-ama', organizationId: 'org-acme', role: 'owner', createdAt: T0 },
    { id: 'm-2', userId: 'u-ben', organizationId: 'org-acme', role: 'admin', createdAt: T0 },
    { id: 'm-3', userId: 'u-ama', organizationId: 'org-globex', role: 'member', createdAt: T0 },
    { id: 'm-4', userId: 'u-cleo', organizationId: 'org-globex', role: 'owner', createdAt: T0 },
  ])
  await h.db.insert(s.projects).values([
    { id: 'p-101', organizationId: 'org-acme', name: 'Project 101', slug: 'project-101', ...at },
    { id: 'p-202', organizationId: 'org-acme', name: 'Project 202', slug: 'project-202', ...at },
    { id: 'p-g', organizationId: 'org-globex', name: 'Globex app', slug: 'app', ...at },
  ])
  await h.db.insert(s.workspaces).values([
    {
      id: 'ws-sales',
      projectId: 'p-101',
      name: 'Sales',
      slug: 'sales',
      colour: 'blue',
      createdBy: 'u-ama',
      createdAt: '2026-10-20T00:00:00.000Z',
      updatedAt: T0,
    },
    {
      id: 'ws-ops',
      projectId: 'p-101',
      name: 'Ops',
      slug: 'ops',
      colour: 'amber',
      createdBy: 'u-ben',
      createdAt: '2026-10-21T00:00:00.000Z',
      updatedAt: T0,
    },
    {
      id: 'ws-202',
      projectId: 'p-202',
      name: 'Default',
      slug: 'default',
      createdAt: T0,
      updatedAt: T0,
    },
    {
      id: 'ws-g',
      projectId: 'p-g',
      name: 'Default',
      slug: 'default',
      createdAt: T0,
      updatedAt: T0,
    },
  ])
  const wf = (id: string, workspaceId: string, name: string, kind = 'workflow') => ({
    id,
    projectId: workspaceId === 'ws-g' ? 'p-g' : workspaceId === 'ws-202' ? 'p-202' : 'p-101',
    workspaceId,
    createdBy: 'u-ama',
    name,
    kind,
    ...at,
  })
  await h.db.insert(s.workflows).values([
    { ...wf('wf-enrich', 'ws-sales', 'Lead enrichment'), createdAt: '2026-10-20T00:00:01.000Z' },
    { ...wf('wf-sync', 'ws-sales', 'CRM sync'), createdAt: '2026-10-20T00:00:02.000Z' },
    {
      ...wf('wf-fn', 'ws-sales', 'Webhook relay', 'script'),
      createdAt: '2026-10-20T00:00:03.000Z',
    },
    { ...wf('wf-draft', 'ws-sales', 'Draft'), createdAt: '2026-10-20T00:00:04.000Z' },
    wf('wf-202', 'ws-202', 'Nightly'),
    wf('wf-g', 'ws-g', 'Globex flow'),
  ])
  await h.db.insert(s.workflowVersions).values([
    { id: 'v-enrich-1', workflowId: 'wf-enrich', version: 1, ir: '{}', createdAt: T0 },
    { id: 'v-enrich-2', workflowId: 'wf-enrich', version: 2, ir: '{}', createdAt: T0 },
    { id: 'v-sync-1', workflowId: 'wf-sync', version: 1, ir: '{}', createdAt: T0 },
  ])
  const dep = (
    id: string,
    workflowId: string,
    versionId: string,
    status: string,
    createdAt: string,
  ) => ({
    id,
    workflowId,
    versionId,
    // As a deploy writes it: the version's number rides on the row.
    versionNumber: Number(versionId.split('-').pop()),
    serviceName: id,
    status,
    createdAt,
    updatedAt: createdAt,
  })
  await h.db
    .insert(s.deployments)
    .values([
      dep('d-1', 'wf-enrich', 'v-enrich-1', 'success', '2026-10-21T00:00:00.000Z'),
      dep('d-2', 'wf-enrich', 'v-enrich-2', 'success', '2026-10-22T00:00:00.000Z'),
      dep('d-3', 'wf-sync', 'v-sync-1', 'failed', '2026-10-22T00:00:00.000Z'),
    ])
  const run = (id: string, workflowId: string, status: string, createdAt: string) => ({
    id,
    workflowId,
    versionId: null,
    connectionId: null,
    instanceId: id,
    status,
    createdAt,
    updatedAt: createdAt,
  })
  await h.db
    .insert(s.workflowRuns)
    .values([
      run('r-1', 'wf-enrich', 'complete', OLD),
      run('r-2', 'wf-enrich', 'errored', '2026-10-28T01:00:00.000Z'),
      run('r-3', 'wf-enrich', 'complete', '2026-10-28T02:00:00.000Z'),
      run('r-4', 'wf-sync', 'complete', '2026-10-28T03:00:00.000Z'),
      run('r-5', 'wf-sync', 'errored', RECENT),
      run('r-6', 'wf-fn', 'running', '2026-10-28T07:00:00.000Z'),
      run('r-7', 'wf-202', 'terminated', '2026-10-28T08:00:00.000Z'),
    ])
}

/**
 * Puts the seed's deployments on an account, as a real deploy always is: a
 * successful row whose account is gone is live nowhere. Opt-in, so the
 * connection lists other suites check stay as seeded.
 */
export async function seedDeployAccount(h: Harness) {
  await h.db.insert(h.schema.connections).values({
    id: 'c-seed',
    organizationId: 'org-acme',
    provider: 'cloudflare',
    name: 'Seed account',
    credentials: '{}',
    createdBy: 'u-ama',
    createdAt: T0,
    updatedAt: T0,
  })
  await h.db.update(h.schema.deployments).set({ connectionId: 'c-seed' })
}
