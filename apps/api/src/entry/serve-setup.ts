import { resolve } from 'node:path'
import { DrizzleDatabaseAdapter } from '@awaitstep/db'
import { createSelfHostExtension } from '../self-host/index.js'
import { migrateInstanceTables } from '../self-host/migrate-fs.js'
import { appPolicyOf } from '../lib/access-policy.js'
import { createTokenCrypto } from '../lib/token-crypto.js'
import { imageStoreFromEnv } from '../lib/image-store-env.js'
import { authSecretFrom } from '../lib/auth-secret.js'
import { cloudflareOAuthFromEnv } from '../lib/cloudflare-oauth-config.js'
import { createConnectionRefresh } from '../lib/connection-refresh.js'
import type { CloudflareOAuthRuntime } from '../lib/cloudflare-oauth-config.js'
import type { ConnectionRefresh } from '@awaitstep/db'
import { serveAddressesFromEnv } from './serve-config.js'
import { openNodeDatabase } from './node-database.js'

export interface ServeSetupOptions {
  /** The repository root, which holds the migrations, the node registry and the web build. */
  appRoot: string
  /**
   * Apply migrations (the app's and the instance tables'). Only the process
   * that starts the others does; they open what it migrated.
   */
  migrate: boolean
  /**
   * What renews a connection's OAuth token when it is read. Absent, this
   * process renews it; a request worker hands it to the background worker.
   */
  refreshConnection?: (oauth: CloudflareOAuthRuntime | undefined) => ConnectionRefresh | undefined
}

/**
 * What every process of the self-host entry opens the same way: the
 * database, its encryption, the addresses, the image store and the
 * self-host extension. Throws, with the setting to fix, when a required one
 * is missing.
 */
export async function openServeSetup(options: ServeSetupOptions) {
  const { appRoot } = options
  const { drizzleDb, dbSchema, provider, close } = await openNodeDatabase({
    url: process.env['DATABASE_URL'],
    sqliteFile: resolve(process.env['DATA_DIR'] ?? '/app/data', 'awaitstep.db'),
    appRoot,
    migratePostgres: true,
    skipMigrations: !options.migrate,
  })

  const tokenEncryptionKey = process.env['TOKEN_ENCRYPTION_KEY']
  if (!tokenEncryptionKey) {
    throw new Error('TOKEN_ENCRYPTION_KEY is required. Generate with: openssl rand -hex 32')
  }
  const authSecret = authSecretFrom(process.env['BETTER_AUTH_SECRET'])
  if (!authSecret) {
    throw new Error('BETTER_AUTH_SECRET is required. Generate with: openssl rand -hex 32')
  }
  const tokenCrypto = await createTokenCrypto(tokenEncryptionKey)
  const { apiPort, webPort, baseURL } = serveAddressesFromEnv(process.env)
  // Before the adapter: reading a connection renews a stale OAuth access token.
  const cloudflareOAuth = cloudflareOAuthFromEnv(process.env, {
    baseURL,
    isDev: false,
    originConfigured: Boolean(process.env['BETTER_AUTH_URL'] || process.env['WEB_URL']),
  })
  const refreshConnection = (options.refreshConnection ?? createConnectionRefresh)(cloudflareOAuth)
  const db = new DrizzleDatabaseAdapter(drizzleDb, dbSchema, { tokenCrypto, refreshConnection })
  const imageStore = imageStoreFromEnv(process.env, db)

  // A self-hosted install: its own Instance settings, on their own tables.
  // This entry never loads an extensions package: a hosted service runs its
  // own Worker entry, which imports nothing from self-host/.
  if (options.migrate) await migrateInstanceTables(drizzleDb, provider, appRoot)
  const extensions = [
    createSelfHostExtension({
      db,
      drizzle: drizzleDb,
      dialect: provider,
      ownerEmails: process.env['INSTANCE_OWNER_EMAIL'],
      hasCloudflareOAuth: Boolean(cloudflareOAuth),
      tokenCrypto,
    }),
  ]

  return {
    drizzleDb,
    dbSchema,
    provider,
    db,
    tokenEncryptionKey,
    authSecret,
    apiPort,
    webPort,
    baseURL,
    cloudflareOAuth,
    imageStore,
    extensions,
    policy: appPolicyOf(extensions),
    refreshConnection,
    close,
  }
}

export type ServeSetup = Awaited<ReturnType<typeof openServeSetup>>
