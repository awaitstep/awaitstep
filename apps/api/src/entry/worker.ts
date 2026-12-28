import { createWorker, type Env } from './worker-app.js'
import { createSelfHostExtension } from '../self-host/index.js'

// The sandbox's Durable Object: the class the SANDBOX binding and the containers config name.
export { Sandbox } from '@awaitstep/provider-cloudflare/sandbox-object'

/** The self-hosted Worker's own variable: addresses that own the install, comma-separated. */
type SelfHostEnv = Env & { INSTANCE_OWNER_EMAIL?: string }

// A self-hosted install: Instance settings on their own tables (the
// INSTANCE_DB migrations). A hosted service's entry never imports them.
export default createWorker(
  {},
  {
    withDatabase: ({ env, database, hasCloudflareOAuth, tokenCrypto }) => [
      createSelfHostExtension({
        db: database.db,
        drizzle: database.drizzle,
        dialect: database.dialect,
        ownerEmails: (env as SelfHostEnv).INSTANCE_OWNER_EMAIL,
        hasCloudflareOAuth,
        tokenCrypto,
      }),
    ],
  },
)
