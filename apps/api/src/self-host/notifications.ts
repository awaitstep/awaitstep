import type { Hono, MiddlewareHandler } from 'hono'
import {
  INSTANCE_CHANNELS,
  type InstanceNotifications,
  type InstanceStore,
} from '@awaitstep/db/self-host'
import { ALERT_LABEL, SHARED_ALERT_KINDS } from '@awaitstep/ir'
import { OWNERS_ONLY, type ApiInstanceNotice } from '@awaitstep/ir/self-host'
import { requireConfirmed } from '../middleware/confirm.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import {
  CHANNEL_TESTS,
  CONFIRMED_CHANNEL_WRITES,
  confirmTypedTest,
  createNotificationChannelRoutes,
  createNotificationPages,
  createNotificationRuleRoutes,
  type ChannelHome,
} from '../routes/notification-channels.js'
import type { AppEnv } from '../types.js'
import { recordInstanceAudit } from './audit.js'

/**
 * The Notifications tab of Instance settings, on the extension's router: the
 * routes of an organization's channels over the instance's own, for instance
 * owners. The router is session only already.
 */
export function mountInstanceNotifications(
  router: Hono<AppEnv>,
  store: InstanceStore,
  notifications: InstanceNotifications,
): void {
  // Every organization reads this in its log, so it names no channel.
  const record: ChannelHome['recordChannel'] = (c) =>
    recordInstanceAudit(
      store,
      {
        userId: c.get('userId'),
        event: 'instance.update',
        facts: { name: '', change: 'Default notification channels' },
        ip: c.get('clientIp'),
      },
      notifications.alerts,
    )
  const home: ChannelHome = {
    channels: (c) => notifications.ownedBy(c.get('userId')).channels,
    alerts: (c) => notifications.ownedBy(c.get('userId')).alerts,
    owner: () => INSTANCE_CHANNELS,
    kinds: SHARED_ALERT_KINDS,
    // The owners name whom they like: no organization's members are meant.
    membersOnly: () => false,
    sender: () => ({ name: 'This instance' }),
    defaults: async () => [],
    sharedDefaults: () => false,
    recordChannel: record,
    recordRule: (c, kind) =>
      recordInstanceAudit(
        store,
        {
          userId: c.get('userId'),
          event: 'instance.update',
          facts: { name: '', change: `Default channels for “${ALERT_LABEL[kind]}”` },
          ip: c.get('clientIp'),
        },
        notifications.alerts,
      ),
  }

  // For the answer: the statements themselves check it again, as they run.
  const ownersOnly: MiddlewareHandler<AppEnv> = async (c, next) =>
    (await store.isOwnerId(c.get('userId'))) ? next() : c.json({ error: OWNERS_ONLY }, 403)
  for (const path of ['/page/*', '/notification-channels/*', '/notification-rules/*']) {
    router.use(path, ownersOnly)
  }
  const keyGenerator = (c: { get: (key: 'userId') => string }) => c.get('userId')
  const writeLimit = createRateLimiter({ windowMs: 60_000, max: 30, keyGenerator })
  const testLimit = createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator })
  for (const [method, path] of CONFIRMED_CHANNEL_WRITES) {
    router.on(method, path, requireConfirmed, writeLimit)
  }
  router.post('/notification-channels/:id/test', confirmTypedTest)
  router.on('POST', CHANNEL_TESTS, testLimit)

  router.route('/page', createNotificationPages(home))
  router.route('/notification-channels', createNotificationChannelRoutes(home))
  router.route('/notification-rules', createNotificationRuleRoutes(home))

  // Whether failures of an organization without a channel reach nothing but the
  // Inbox: the dashboard home's notice, for instance owners alone.
  router.get('/channel-notice', async (c) => {
    // With email each person is told of failures anyway.
    const body: ApiInstanceNotice = {
      show:
        !c.get('alerts').kinds.includes('email') && (await store.failuresUnheard(c.get('userId'))),
    }
    return c.json(body)
  })
}
