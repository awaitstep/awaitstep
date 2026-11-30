import { defineConfig } from 'drizzle-kit'

// The self-hosted install's own migration track (Instance settings): its own
// folder and its own migrations table, so a hosted service that applies the
// core track never creates these tables.
const dialect = process.env['DB_DIALECT'] === 'pg' ? 'postgresql' : 'sqlite'

export default defineConfig({
  schema:
    dialect === 'postgresql'
      ? './drizzle-schema.instance.pg.ts'
      : './drizzle-schema.instance.sqlite.ts',
  out: dialect === 'postgresql' ? './drizzle/self-host/pg' : './drizzle/self-host/sqlite',
  dialect,
  migrations: { table: '__drizzle_migrations_instance' },
  dbCredentials:
    dialect === 'postgresql'
      ? { url: process.env['DATABASE_URL']! }
      : { url: process.env['DATABASE_URL'] ?? 'file:../../apps/api/awaitstep.db' },
})
