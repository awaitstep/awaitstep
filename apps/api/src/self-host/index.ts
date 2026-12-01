// A self-hosted install's own features (Instance settings): its rules, owners
// and switches, as one extension. Only the self-hosted entry points import
// this folder; core code never does, so a hosted service built from the same
// app neither bundles, migrates nor calls any of it.

import type { DatabaseAdapter } from '@awaitstep/db'
import { InstanceStore } from '@awaitstep/db/self-host'
import { SELF_HOST_RELEASE_NOTES } from '@awaitstep/release-notes/self-host'
import type { AppExtension } from '../types.js'
import { createInstanceRules, parseOwnerEmails } from './rules.js'
import { instanceRoutes } from './routes.js'

/** The extension's id: its routes are at `/api/ext/instance`, its facts at `GET /api/instance` → `ext.instance`. */
export const INSTANCE_EXTENSION_ID = 'instance'

export interface SelfHostOptions {
  /** The app's database adapter. */
  db: DatabaseAdapter
  /** The drizzle instance under it, which the instance tables are read through. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- either dialect's drizzle instance
  drizzle: any
  dialect: 'pg' | 'sqlite'
  /** `INSTANCE_OWNER_EMAIL`: addresses that own the install, comma-separated. */
  ownerEmails?: string
  /** Whether the install has Cloudflare OAuth: pasted tokens can't be switched off without it. */
  hasCloudflareOAuth: boolean
}

/**
 * The Instance settings extension. Its `access` policy also goes to
 * `createAuth`, which is built before the app: pass `extension.access` there.
 */
export function createSelfHostExtension(options: SelfHostOptions): AppExtension {
  const store = new InstanceStore(options.drizzle, options.dialect)
  const rules = createInstanceRules(store, options.db, {
    ownerEmails: parseOwnerEmails(options.ownerEmails),
    hasCloudflareOAuth: options.hasCloudflareOAuth,
  })
  return {
    id: INSTANCE_EXTENSION_ID,
    releaseNotes: SELF_HOST_RELEASE_NOTES,
    access: rules.access,
    settings: rules.settings,
    routes: instanceRoutes(store, rules),
  }
}
