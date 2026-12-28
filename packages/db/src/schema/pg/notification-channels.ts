import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { organization, user } from './auth.js'
import { isoTimestamp } from './iso-timestamp.js'

// Where an organization's alerts go besides the Inbox. `target` is what a page
// may show; `config` holds the addresses, tokens and header values, encrypted,
// and is read only to send or to change the channel.
export const notificationChannels = pgTable(
  'notification_channels',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: ['slack', 'discord', 'telegram', 'email', 'webhook'],
    }).notNull(),
    name: text('name').notNull(),
    target: text('target').notNull(),
    config: text('config').notNull(),
    // Raised with every change to the name or the setup, so an edit of an older one is refused.
    revision: integer('revision').notNull().default(1),
    enabled: boolean('enabled').notNull().default(true),
    lastStatus: text('last_status', { enum: ['delivered', 'failed'] }),
    lastError: text('last_error'),
    lastSentAt: isoTimestamp('last_sent_at'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: isoTimestamp('created_at').notNull(),
    updatedAt: isoTimestamp('updated_at').notNull(),
  },
  (table) => [index('idx_notification_channels_org').on(table.organizationId)],
)

// Which channels an alert goes to. Position 1 is sent first, and channels at
// one position together; the next position is a backup.
export const notificationRules = pgTable(
  'notification_rules',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    position: integer('position').notNull(),
    channelId: text('channel_id')
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
  },
  (table) => [
    uniqueIndex('uq_notification_rules_channel').on(
      table.organizationId,
      table.kind,
      table.channelId,
    ),
    index('idx_notification_rules_channel').on(table.channelId),
  ],
)

// Which save an alert's steps are from: a new `version` each time, and no row
// before the first. The steps can be none, so they can't carry it themselves.
export const notificationRuleVersions = pgTable(
  'notification_rule_versions',
  {
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    version: text('version').notNull(),
    // Send nothing, a shared default neither. No steps and not off follows the default.
    off: boolean('off').notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.kind] })],
)

// An alert as it was raised. The unique group is what folds repeats: a second
// failure of a workflow within the hour finds its row and writes nothing.
export const notificationMessages = pgTable(
  'notification_messages',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    groupKey: text('group_key').notNull(),
    // The facts it is worded from, as JSON: cleaned, and no secrets.
    facts: text('facts').notNull(),
    createdAt: isoTimestamp('created_at').notNull(),
    deadline: isoTimestamp('deadline').notNull(),
  },
  (table) => [
    uniqueIndex('uq_notification_messages_group').on(table.organizationId, table.groupKey),
    index('idx_notification_messages_created').on(table.createdAt),
  ],
)

// One message to one channel. `next_at` is when it is to be tried (again), or
// when a sender that died with it loses it; null once it is settled, so the
// one index the senders read holds only what is still to do.
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => notificationMessages.id, { onDelete: 'cascade' }),
    channelId: text('channel_id')
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    status: text('status', {
      enum: [
        'waiting',
        'sending',
        'delivered',
        'failed',
        'not_needed',
        'held_back',
        'over_limit',
        'skipped',
        'expired',
      ],
    }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAt: isoTimestamp('next_at'),
    error: text('error'),
    createdAt: isoTimestamp('created_at').notNull(),
    updatedAt: isoTimestamp('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.channelId] }),
    index('idx_notification_deliveries_due')
      .on(table.nextAt)
      .where(sql`next_at is not null`),
    index('idx_notification_deliveries_channel').on(table.channelId, table.createdAt),
  ],
)
