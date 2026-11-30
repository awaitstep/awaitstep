import { afterEach, describe, expect, it } from 'vitest'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'

// A SQLite table rebuild (CREATE __new_x, copy, DROP x, RENAME) deletes every
// row that cascades from x when foreign keys are on, and on D1 they always
// are: each migration runs in a transaction, where the file's own
// `PRAGMA foreign_keys=OFF` does nothing. These tests apply the migrations the
// way D1 does, and refuse a new rebuild of a table other tables cascade from.

const CORE_FOLDER = fileURLToPath(new URL('../../drizzle/sqlite', import.meta.url))
const INSTANCE_FOLDER = fileURLToPath(new URL('../../drizzle/self-host/sqlite', import.meta.url))

/**
 * Rebuilds of a table other tables cascade from, and why each is safe. A new
 * entry needs the children saved before the DROP and restored after the
 * RENAME (as 0029/0030 do), and a test below that runs it with data.
 */
const REBUILDS_THAT_KEEP_CHILDREN: Record<string, string> = {
  '0001_goofy_dorian_gray':
    'shipped in every release from v1.0, before any install held data worth keeping',
  '0029_keys_scope_expand': 'keeps child keys aside; tested below',
  '0030_keys_scope_contract': 'keeps child keys and key scope rows aside; tested below',
}

interface Journal {
  entries: { tag: string }[]
}

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function readJournal(folder: string): Journal {
  return JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as Journal
}

function indexOf(tag: string): number {
  const index = readJournal(CORE_FOLDER).entries.findIndex((entry) => entry.tag.endsWith(`_${tag}`))
  expect(index, `migration ${tag} is in the journal`).toBeGreaterThan(0)
  return index
}

/** A database migrated up to (not including) `tag`, by drizzle's migrator. */
function databaseBefore(tag: string): { sqlite: Database.Database; from: number } {
  const from = indexOf(tag)
  const dir = mkdtempSync(join(tmpdir(), 'awaitstep-rebuild-'))
  temps.push(dir)
  cpSync(CORE_FOLDER, dir, { recursive: true })
  const journal = readJournal(dir)
  journal.entries = journal.entries.slice(0, from)
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal))
  const sqlite = new Database(':memory:')
  migrate(drizzle(sqlite), { migrationsFolder: dir })
  sqlite.pragma('foreign_keys = ON')
  return { sqlite, from }
}

/** The rest of the core migrations, applied the way D1 applies them. */
function applyLikeD1(sqlite: Database.Database, from: number): void {
  for (const { tag } of readJournal(CORE_FOLDER).entries.slice(from)) {
    const statements = readFileSync(join(CORE_FOLDER, `${tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '')
    sqlite.transaction(() => {
      for (const statement of statements) sqlite.exec(statement)
    })()
  }
}

const now = '2026-11-01T00:00:00.000Z'
const seedOrg = `
  INSERT INTO organization (id, name, slug, createdAt) VALUES ('org-1', 'Acme', 'acme', '${now}');
  INSERT INTO projects (id, organization_id, name, slug, created_at, updated_at) VALUES ('p-1', 'org-1', 'One', 'one', '${now}', '${now}');
`

function key(id: string, columns: Record<string, string>): string {
  const all = {
    id: `'${id}'`,
    created_by: "'u-1'",
    name: `'${id}'`,
    key_hash: `'hash-${id}'`,
    key_prefix: "'ask_'",
    scopes: '\'["read"]\'',
    created_at: `'${now}'`,
    ...columns,
  }
  return `INSERT INTO api_keys (${Object.keys(all).join(', ')}) VALUES (${Object.values(all).join(', ')});`
}

describe('SQLite table rebuilds on D1', () => {
  it('keeps child keys when api_keys is rebuilt from a v1.4-era database', () => {
    const { sqlite, from } = databaseBefore('keys_scope_expand')
    sqlite.exec(
      seedOrg +
        key('k-parent', { organization_id: "'org-1'" }) +
        key('k-child', { organization_id: "'org-1'", parent_key_id: "'k-parent'" }) +
        key('k-project', { project_id: "'p-1'" }),
    )

    applyLikeD1(sqlite, from)

    expect(
      sqlite.prepare('SELECT id, parent_key_id AS parent FROM api_keys ORDER BY id').all(),
    ).toEqual([
      { id: 'k-child', parent: 'k-parent' },
      { id: 'k-parent', parent: null },
      { id: 'k-project', parent: null },
    ])
    expect(sqlite.prepare('SELECT key_id, project_id FROM api_key_projects').all()).toEqual([
      { key_id: 'k-project', project_id: 'p-1' },
    ])
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
  })

  it('keeps scope rows written between the expand and contract migrations', () => {
    const { sqlite, from } = databaseBefore('keys_scope_contract')
    sqlite.exec(
      seedOrg +
        key('k-scoped', { organization_id: "'org-1'", level: "'project'" }) +
        key('k-old', { organization_id: "'org-1'", project_id: "'p-1'", level: "'project'" }) +
        `INSERT INTO api_key_projects (key_id, project_id, revoked_at) VALUES ('k-scoped', 'p-1', '${now}');`,
    )

    applyLikeD1(sqlite, from)

    expect(
      sqlite
        .prepare('SELECT key_id, project_id, revoked_at FROM api_key_projects ORDER BY key_id')
        .all(),
    ).toEqual([
      { key_id: 'k-old', project_id: 'p-1', revoked_at: null },
      { key_id: 'k-scoped', project_id: 'p-1', revoked_at: now },
    ])
  })
})

/** `ON DELETE` actions that change a child row when its parent goes. */
const CHILD_CHANGING =
  /REFERENCES\s+`?(\w+)`?\s*\([^)]*\)[^,\n]*?ON DELETE (?:cascade|set null|set default)/gi

function statementsOf(folder: string): { tag: string; statement: string }[] {
  return readJournal(folder).entries.flatMap(({ tag }) =>
    readFileSync(join(folder, `${tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((statement) => ({ tag, statement })),
  )
}

function addChildren(children: Map<string, Set<string>>, statement: string): void {
  const owner = /(?:CREATE TABLE|ALTER TABLE)\s+`(\w+)`/i.exec(statement)?.[1]
  if (!owner) return
  for (const ref of statement.matchAll(CHILD_CHANGING)) {
    const parent = ref[1] as string
    children.set(parent, (children.get(parent) ?? new Set()).add(owner))
  }
}

/**
 * Tables dropped while another table's rows would be deleted or changed by
 * it (cascade, set null, set default). References from `alsoReferencing`
 * count from the start: the instance track points at core tables, and its
 * migrations may run before any core one.
 */
function cascadingDrops(
  folder: string,
  alsoReferencing: string[] = [],
): { tag: string; table: string }[] {
  const children = new Map<string, Set<string>>()
  for (const other of alsoReferencing) {
    for (const { statement } of statementsOf(other)) addChildren(children, statement)
  }
  const found: { tag: string; table: string }[] = []
  for (const { tag, statement } of statementsOf(folder)) {
    addChildren(children, statement)
    const dropped = /DROP TABLE\s+(?:IF EXISTS\s+)?`?(\w+)`?/i.exec(statement)?.[1]
    if (dropped && children.has(dropped)) found.push({ tag, table: dropped })
  }
  return found
}

describe('SQLite migrations', () => {
  it.each([
    ['core', CORE_FOLDER, [INSTANCE_FOLDER]],
    ['instance', INSTANCE_FOLDER, [CORE_FOLDER]],
  ])(
    '%s: no rebuild drops a table whose children it would change, unless it keeps them',
    (_, folder, others) => {
      const unhandled = cascadingDrops(folder, others).filter(
        ({ tag }) => !(tag in REBUILDS_THAT_KEEP_CHILDREN),
      )
      expect(unhandled).toEqual([])
    },
  )

  it('sees set-null children, and instance tables that point at a core table', () => {
    const guard = fileURLToPath(new URL('./fixtures/rebuild-guard', import.meta.url))
    expect(cascadingDrops(join(guard, 'core'))).toEqual([
      { tag: '0001_rebuild_user', table: 'user' },
    ])
    // core-plain: the same, but its only child of `user` is in the instance track.
    expect(cascadingDrops(join(guard, 'core-plain'))).toEqual([])
    expect(cascadingDrops(join(guard, 'core-plain'), [join(guard, 'instance')])).toEqual([
      { tag: '0001_rebuild_user', table: 'user' },
    ])
  })

  it('the list of handled rebuilds names only migrations that still rebuild', () => {
    const tags = new Set(cascadingDrops(CORE_FOLDER, [INSTANCE_FOLDER]).map(({ tag }) => tag))
    expect(Object.keys(REBUILDS_THAT_KEEP_CHILDREN).filter((tag) => !tags.has(tag))).toEqual([])
  })
})
