// `@awaitstep/db/self-host`: a self-hosted install's own tables (Instance
// settings) and the store that reads and writes them. Never re-exported from
// the package's main entry: a hosted service neither bundles nor migrates it.

import * as pg from './schema/pg.js'
import * as sqlite from './schema/sqlite.js'

export { InstanceStore } from './store.js'
export { InstanceAssistant } from './assistant.js'
export { INSTANCE_CHANNELS, InstanceNotifications } from './notifications.js'
export type {
  InstanceDeployLoggingRow,
  InstanceSettingsRow,
  InstanceRulesRow,
  SignUpFactsRow,
  InstanceSettingsPatch,
  InstanceOwnerRow,
  InstanceOwnerInviteRow,
  InstanceOwnersRows,
} from './types.js'

/** The instance tables, per dialect. */
export const instanceSchema = { pg, sqlite } as const

/**
 * The instance tables' own migration track, applied after the core one by a
 * self-hosted entry point only. Folders are relative to the repository root;
 * the table is where drizzle records what it applied (`drizzle` schema on
 * Postgres).
 */
export const INSTANCE_MIGRATIONS = {
  pg: { folder: 'packages/db/drizzle/self-host/pg', table: '__drizzle_migrations_instance' },
  sqlite: {
    folder: 'packages/db/drizzle/self-host/sqlite',
    table: '__drizzle_migrations_instance',
  },
} as const
