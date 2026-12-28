// The instance track's tables for drizzle-kit: src/self-host/schema/pg.ts, flattened.
import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  pgTable,
  text,
  uniqueIndex,
  boolean,
  timestamp,
} from 'drizzle-orm/pg-core'
import { organization, user } from './drizzle-schema.pg'

// A self-hosted install's own tables (Instance settings), on their own
// migration track: a hosted service never creates them.

// How the install works for everyone on it: one row, id `instance`.
export const instanceSettings = pgTable('instance_settings', {
  id: text('id').primaryKey(),
  // `open`: anyone can create an account. `invited`: only with a pending invite.
  signups: text('signups', { enum: ['open', 'invited'] })
    .notNull()
    .default('open'),
  // JSON array of lowercase domains; empty allows any address.
  allowedDomains: text('allowed_domains').notNull().default('[]'),
  orgCreation: text('org_creation', { enum: ['anyone', 'owners'] })
    .notNull()
    .default('anyone'),
  requireSecondStep: boolean('require_second_step').notNull().default(false),
  // JSON array of feature switches turned off on the page.
  disabledFeatures: text('disabled_features').notNull().default('[]'),
  // Off: no new audit events are written; the ones kept stay readable.
  auditLog: boolean('audit_log').notNull().default(true),
  // Where node templates and icons come from; null uses REGISTRY_URL.
  registryUrl: text('registry_url'),
  // What a deployed Worker records unless its workflow says: JSON of the five
  // switches; null uses the built-in default (logs and traces on, not kept).
  cloudflareObservability: text('cloudflare_observability'),
  // The most nodes a workflow or function may hold; null uses WORKFLOW_NODE_LIMIT.
  nodeLimit: integer('node_limit'),
  // When the first-run instance setup was saved or skipped; null until then.
  setupAt: timestamp('setup_at', { mode: 'string' }),
  updatedAt: timestamp('updated_at', { mode: 'string' }),
  updatedBy: text('updated_by'),
})

// Who runs the install: may open Instance settings. One row per owner.
export const instanceOwners = pgTable('instance_owners', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
})

// Addresses an owner made instance owners before they had an account. The
// first sign-in with the address proven its own makes that account an owner
// and removes the row; until then it lets the address sign up and sign in.
export const instanceOwnerInvites = pgTable('instance_owner_invites', {
  // Lowercase.
  email: text('email').primaryKey(),
  invitedBy: text('invited_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
  expiresAt: timestamp('expires_at', { mode: 'string' }).notNull(),
})

// Where alerts of organizations that chose nothing themselves go, set up by an
// instance owner: shaped as the core notification tables, for all of them at once.
export const instanceNotificationChannels = pgTable('instance_notification_channels', {
  id: text('id').primaryKey(),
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
  lastSentAt: timestamp('last_sent_at', { mode: 'string' }),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
  updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
})

// Which channels an alert goes to. Position 1 is sent first, and channels at
// one position together; the next position is a backup.
export const instanceNotificationRules = pgTable(
  'instance_notification_rules',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    position: integer('position').notNull(),
    channelId: text('channel_id')
      .notNull()
      .references(() => instanceNotificationChannels.id, { onDelete: 'cascade' }),
  },
  (table) => [
    uniqueIndex('uq_instance_notification_rules_channel').on(table.kind, table.channelId),
    index('idx_instance_notification_rules_channel').on(table.channelId),
  ],
)

// Which save an alert's steps are from: a new `version` each time.
export const instanceNotificationRuleVersions = pgTable('instance_notification_rule_versions', {
  kind: text('kind').primaryKey(),
  version: text('version').notNull(),
})

// An alert as it was raised. The unique group is what folds repeats: a second
// failure of a workflow within the hour finds its row and writes nothing.
export const instanceNotificationMessages = pgTable(
  'instance_notification_messages',
  {
    id: text('id').primaryKey(),
    // Whose alert it is; null for one about the instance itself.
    organizationId: text('organization_id').references(() => organization.id, {
      onDelete: 'cascade',
    }),
    kind: text('kind').notNull(),
    groupKey: text('group_key').notNull(),
    // The facts it is worded from, as JSON: cleaned, and no secrets.
    facts: text('facts').notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    deadline: timestamp('deadline', { mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_instance_notification_messages_group').on(table.organizationId, table.groupKey),
    index('idx_instance_notification_messages_created').on(table.createdAt),
  ],
)

// One message to one channel. `next_at` is when it is to be tried (again), or
// when a sender that died with it loses it; null once it is settled, so the
// one index the senders read holds only what is still to do.
export const instanceNotificationDeliveries = pgTable(
  'instance_notification_deliveries',
  {
    // No foreign key: one whose organization was deleted keeps counting towards the hour's limits.
    messageId: text('message_id').notNull(),
    channelId: text('channel_id')
      .notNull()
      .references(() => instanceNotificationChannels.id, { onDelete: 'cascade' }),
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
    nextAt: timestamp('next_at', { mode: 'string' }),
    error: text('error'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.channelId] }),
    index('idx_instance_notification_deliveries_due')
      .on(table.nextAt)
      .where(sql`next_at is not null`),
    index('idx_instance_notification_deliveries_channel').on(table.channelId, table.createdAt),
  ],
)

// The model every organization's Assistant uses until it connects its own: one
// row, id `instance`. The Assistant's own switch is with the feature switches.
export const instanceAssistant = pgTable('instance_assistant', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  // A JSON array of names; the first answers unless another is picked.
  models: text('models').notNull(),
  address: text('address'),
  key: text('key'),
  keySetBy: text('key_set_by').references(() => user.id, { onDelete: 'set null' }),
  keySetAt: timestamp('key_set_at', { mode: 'string' }).notNull(),
  revision: text('revision').notNull(),
  // Connected, but not to be used: its key and models are kept.
  off: boolean('off').notNull().default(false),
})
