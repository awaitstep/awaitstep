import { fileURLToPath } from 'node:url'

/** The SQLite migrations, as drizzle-kit wrote them. */
export const SQLITE_FOLDER = fileURLToPath(new URL('../../../drizzle/sqlite', import.meta.url))

/** The Postgres migrations, as drizzle-kit wrote them. */
export const PG_FOLDER = fileURLToPath(new URL('../../../drizzle/pg', import.meta.url))
