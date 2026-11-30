import { createWorker, type Env } from './worker-app.js'
import { createSelfHostExtension } from '../self-host/index.js'

// Re-export Sandbox DO class — required by wrangler when containers config is enabled.
// If the SANDBOX binding is not configured, this export is unused and harmless.
export { Sandbox } from '@cloudflare/sandbox'

/** The self-hosted Worker's own variable: addresses that own the install, comma-separated. */
type SelfHostEnv = Env & { INSTANCE_OWNER_EMAIL?: string }

// A self-hosted install: Instance settings on their own tables (the
// INSTANCE_DB migrations). A hosted service's entry never imports them.
export default createWorker(
  {},
  {
    withDatabase: ({ env, database, hasCloudflareOAuth }) => [
      createSelfHostExtension({
        db: database.db,
        drizzle: database.drizzle,
        dialect: database.dialect,
        ownerEmails: (env as SelfHostEnv).INSTANCE_OWNER_EMAIL,
        hasCloudflareOAuth,
      }),
    ],
  },
)
