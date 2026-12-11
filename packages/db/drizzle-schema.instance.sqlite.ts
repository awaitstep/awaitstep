// The instance track's tables for drizzle-kit: src/self-host/schema/sqlite.ts, flattened.
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core'
import { user } from './drizzle-schema.sqlite'

// A self-hosted install's own tables (Instance settings), on their own
// migration track: a hosted service never creates them.

// How the install works for everyone on it: one row, id `instance`.
export const instanceSettings = sqliteTable('instance_settings', {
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
  requireSecondStep: integer('require_second_step', { mode: 'boolean' }).notNull().default(false),
  // JSON array of feature switches turned off on the page.
  disabledFeatures: text('disabled_features').notNull().default('[]'),
  // Off: no new audit events are written; the ones kept stay readable.
  auditLog: integer('audit_log', { mode: 'boolean' }).notNull().default(true),
  // Where node templates and icons come from; null uses REGISTRY_URL.
  registryUrl: text('registry_url'),
  // What a deployed Worker records unless its workflow says: JSON of the five
  // switches; null uses the built-in default (logs and traces on, not kept).
  cloudflareObservability: text('cloudflare_observability'),
  // The most nodes a workflow or function may hold; null uses WORKFLOW_NODE_LIMIT.
  nodeLimit: integer('node_limit'),
  // When the first-run instance setup was saved or skipped; null until then.
  setupAt: text('setup_at'),
  updatedAt: text('updated_at'),
  updatedBy: text('updated_by'),
})

// Who runs the install: may open Instance settings. One row per owner.
export const instanceOwners = sqliteTable('instance_owners', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
})

// Addresses an owner made instance owners before they had an account. The
// first sign-in with the address proven its own makes that account an owner
// and removes the row; until then it lets the address sign up and sign in.
export const instanceOwnerInvites = sqliteTable('instance_owner_invites', {
  // Lowercase.
  email: text('email').primaryKey(),
  invitedBy: text('invited_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
})
