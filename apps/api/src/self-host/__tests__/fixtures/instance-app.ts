import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import {
  INSTANCE_MIGRATIONS,
  InstanceAssistant,
  InstanceNotifications,
  InstanceStore,
  instanceSchema,
} from '@awaitstep/db/self-host'
import { createSqliteApp, type SqliteApp } from '../../../__tests__/sqlite-app.js'
import { createInstanceRules, type InstanceRules, type InstanceRulesOptions } from '../../rules.js'
import { instanceRoutes } from '../../routes.js'
import { INSTANCE_EXTENSION_ID } from '../../index.js'

// The app on a real SQLite database with the instance track applied after
// the core one, and the Instance settings extension mounted: what a
// self-hosted entry builds. `rules` is the extension's own, to clear its cache.

const TRACK = fileURLToPath(
  new URL('../../../../../../packages/db/drizzle/self-host/sqlite', import.meta.url),
)

export interface InstanceApp extends SqliteApp {
  store: InstanceStore
  rules: InstanceRules
  notifications: InstanceNotifications
  instance: typeof instanceSchema.sqlite
  /** Makes a seeded person an instance owner, as the claim rule or another owner would. */
  makeOwner(userId: string): Promise<void>
}

export function createInstanceApp(
  options: InstanceRulesOptions = {},
  app: Omit<NonNullable<Parameters<typeof createSqliteApp>[0]>, 'withDatabase'> = {},
): InstanceApp {
  let built:
    { store: InstanceStore; rules: InstanceRules; notifications: InstanceNotifications } | undefined
  const h = createSqliteApp({
    ...app,
    withDatabase: ({ adapter, db }) => {
      migrate(db, { migrationsFolder: TRACK, migrationsTable: INSTANCE_MIGRATIONS.sqlite.table })
      const store = new InstanceStore(db, 'sqlite')
      const notifications = new InstanceNotifications(db, 'sqlite', app.tokenCrypto)
      const assistant = new InstanceAssistant(db, 'sqlite', app.tokenCrypto)
      const rules = createInstanceRules(store, adapter, {
        alerts: notifications.alerts,
        ...options,
      })
      built = { store, rules, notifications }
      return [
        {
          id: INSTANCE_EXTENSION_ID,
          access: rules.access,
          settings: { ...rules.settings, assistantModel: () => assistant.forUse() },
          routes: instanceRoutes(store, rules, notifications, assistant, app.assistant),
          alertStore: notifications.alerts,
        },
      ]
    },
  })
  const { store, rules, notifications } = built!
  const instance = instanceSchema.sqlite
  return {
    ...h,
    store,
    rules,
    notifications,
    instance,
    async makeOwner(userId) {
      await h.db
        .insert(instance.instanceOwners)
        .values({ userId, createdAt: '2026-10-20T00:00:00.000Z' })
    },
  }
}
