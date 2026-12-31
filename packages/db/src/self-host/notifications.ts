import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import type { TokenCrypto } from '../crypto.js'
import type { AlertStore, NotificationChannelStore } from '../notification-channel-types.js'
import { AlertsAdapter } from '../adapters/alerts.js'
import { aliasedFrom, type Dialect } from '../adapters/json-array.js'
import { NotificationChannelsAdapter } from '../adapters/notification-channels.js'
import * as pgCore from '../schema/pg/index.js'
import * as sqliteCore from '../schema/sqlite/index.js'
import * as pgInstance from './schema/pg.js'
import * as sqliteInstance from './schema/sqlite.js'

/** Whose the instance's channels are, where a store asks for an organization: the settings row's id. */
export const INSTANCE_CHANNELS = 'instance'

interface InstanceChannelStores {
  readonly channels: NotificationChannelStore
  readonly alerts: AlertStore
}

/**
 * The instance's own notification channels, and the alerts on their way to
 * them: those of organizations that chose nothing for a kind, and what
 * happens to the instance itself. These are the server's own; what a person
 * reads and changes goes through `ownedBy`.
 */
export class InstanceNotifications implements InstanceChannelStores {
  readonly channels: NotificationChannelStore
  readonly alerts: AlertStore

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- either dialect's drizzle instance
    private db: any,
    private dialect: Dialect,
    private crypto?: TokenCrypto,
  ) {
    const { channels, alerts } = this.stores()
    this.channels = channels
    this.alerts = alerts
  }

  /** The same for one person: every statement finds and changes nothing once they own the instance no more. */
  ownedBy(userId: string): InstanceChannelStores {
    const { instanceOwners } = this.dialect === 'pg' ? pgInstance : sqliteInstance
    const owner = aliasedTable(
      instanceOwners as typeof sqliteInstance.instanceOwners,
      'inst_viewer',
    )
    return this.stores(
      sql`exists (select 1 from ${aliasedFrom(owner)} where ${owner.userId} = ${userId})`,
    )
  }

  private stores(allowed?: SQL): InstanceChannelStores {
    const { db, dialect, crypto } = this
    const core = dialect === 'pg' ? pgCore : sqliteCore
    const own = dialect === 'pg' ? pgInstance : sqliteInstance
    const tables = {
      notificationChannels: own.instanceNotificationChannels,
      notificationRules: own.instanceNotificationRules,
      notificationRuleVersions: own.instanceNotificationRuleVersions,
      notificationMessages: own.instanceNotificationMessages,
      notificationDeliveries: own.instanceNotificationDeliveries,
      member: core.member,
      user: core.user,
    }
    const channels = new NotificationChannelsAdapter(
      db,
      { ...tables, organization: own.instanceSettings },
      dialect,
      crypto,
      allowed,
    )
    const alerts = new AlertsAdapter(
      db,
      {
        ...tables,
        organization: core.organization,
        projects: core.projects,
        workspaces: core.workspaces,
        apiKeys: core.apiKeys,
        apiKeyProjects: core.apiKeyProjects,
        apiKeyWorkspaces: core.apiKeyWorkspaces,
        connections: core.connections,
      },
      dialect,
      crypto,
      {
        notificationRules: core.notificationRules,
        notificationRuleVersions: core.notificationRuleVersions,
        notificationMessages: core.notificationMessages,
        settings: own.instanceSettings,
      },
      allowed,
    )
    return { channels, alerts }
  }
}
