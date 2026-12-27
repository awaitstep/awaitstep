import { createAlerts, createChannelSenders, type Alerts } from '../lib/alerts/index.js'
import { extensionAlertStores } from '../lib/extensions.js'
import type { AppEmails, AppExtension } from '../types.js'
import { createPublicFetch } from './public-fetch.js'
import { privateHostsFromEnv } from './serve-config.js'

/** Alerts as a self-hosted server sends them: to public addresses and the private hosts it allows. */
export function notificationAlerts(
  env: Record<string, string | undefined>,
  {
    emails,
    webUrl,
    extensions = [],
  }: { emails: AppEmails; webUrl: string; extensions?: readonly AppExtension[] },
): Alerts {
  const allows = privateHostsFromEnv(env)
  return createAlerts({
    senders: createChannelSenders({ emails, fetch: createPublicFetch({ allows }) }),
    webUrl,
    stores: extensionAlertStores(extensions),
    // Node has no limit on connections.
    atOnce: 20,
    allowsHttp: (host) => allows(new URL(`http://${host}`)),
  })
}
