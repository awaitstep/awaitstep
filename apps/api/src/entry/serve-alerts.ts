import { createAlerts, createChannelSenders, type Alerts } from '../lib/alerts/index.js'
import type { AppEmails } from '../types.js'
import { createPublicFetch } from './public-fetch.js'
import { privateHostsFromEnv } from './serve-config.js'

/** Alerts as a self-hosted server sends them: to public addresses and the private hosts it allows. */
export function notificationAlerts(
  env: Record<string, string | undefined>,
  { emails, webUrl }: { emails: AppEmails; webUrl: string },
): Alerts {
  const allows = privateHostsFromEnv(env)
  return createAlerts({
    senders: createChannelSenders({ emails, fetch: createPublicFetch({ allows }) }),
    webUrl,
    // Node has no limit on connections.
    atOnce: 20,
    allowsHttp: (host) => allows(new URL(`http://${host}`)),
  })
}
