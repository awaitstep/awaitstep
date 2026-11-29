import { sql } from 'drizzle-orm'
import { pgTable, text, boolean, integer, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { isoTimestamp } from './iso-timestamp.js'

export const user = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    createdAt: isoTimestamp('created_at')
      .notNull()
      .default(sql`now()`),
    updatedAt: isoTimestamp('updated_at')
      .notNull()
      .default(sql`now()`),
    // When the person finished (or left) the first-run screens at /welcome; null until then.
    onboardedAt: isoTimestamp('onboarded_at'),
    twoFactorEnabled: boolean('two_factor_enabled').default(false),
    // Runs this install: may open Instance settings. Never set on Cloud.
    instanceOwner: boolean('instance_owner').notNull().default(false),
  },
  (table) => [index('idx_user_email').on(table.email)],
)

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: isoTimestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: isoTimestamp('created_at').notNull(),
    updatedAt: isoTimestamp('updated_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    activeOrganizationId: text('active_organization_id'),
    // When this session last proved a second step (a code or a passkey); null until then.
    confirmedAt: isoTimestamp('confirmed_at'),
  },
  (table) => [
    index('idx_session_user_id').on(table.userId),
    index('idx_session_token').on(table.token),
  ],
)

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: isoTimestamp('access_token_expires_at'),
    refreshTokenExpiresAt: isoTimestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: isoTimestamp('created_at').notNull(),
    updatedAt: isoTimestamp('updated_at').notNull(),
  },
  (table) => [index('idx_account_user_id').on(table.userId)],
)

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: isoTimestamp('expires_at').notNull(),
    createdAt: isoTimestamp('created_at').default(sql`now()`),
    updatedAt: isoTimestamp('updated_at').default(sql`now()`),
  },
  (table) => [index('idx_verification_identifier').on(table.identifier)],
)

// How a self-hosted install works for everyone on it: one row, id `instance`.
// Instance owners change it on the Instance settings page; Cloud never reads it.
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
  // When the first-run instance setup was saved or skipped; null until then.
  setupAt: isoTimestamp('setup_at'),
  updatedAt: isoTimestamp('updated_at'),
  updatedBy: text('updated_by'),
})

// Addresses an owner made instance owners before they had an account. The
// first sign-in with the address proven its own makes that account an owner
// and removes the row; until then it lets the address sign up and sign in.
export const instanceOwnerInvites = pgTable('instance_owner_invites', {
  // Lowercase.
  email: text('email').primaryKey(),
  invitedBy: text('invited_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: isoTimestamp('created_at').notNull(),
  expiresAt: isoTimestamp('expires_at').notNull(),
})

// The authenticator app (better-auth two-factor): one row per person. The
// secret and recovery codes are encrypted; none of it leaves the API.
export const twoFactor = pgTable(
  'two_factor',
  {
    id: text('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    verified: boolean('verified').default(true),
    failedVerificationCount: integer('failed_verification_count').default(0),
    lockedUntil: isoTimestamp('locked_until'),
  },
  (table) => [uniqueIndex('idx_two_factor_user_id').on(table.userId)],
)

// Passkeys (better-auth passkey): a way to sign in, many per person.
export const passkey = pgTable(
  'passkey',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    createdAt: isoTimestamp('created_at'),
    aaguid: text('aaguid'),
  },
  (table) => [
    index('idx_passkey_user_id').on(table.userId),
    uniqueIndex('idx_passkey_credential_id').on(table.credentialID),
  ],
)

export const organization = pgTable('organization', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  metadata: text('metadata'),
  createdAt: isoTimestamp('created_at')
    .notNull()
    .default(sql`now()`),
})

export const member = pgTable(
  'member',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: isoTimestamp('created_at')
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index('idx_member_user_id').on(table.userId),
    index('idx_member_org_id').on(table.organizationId),
    // One row per person and organization: better-auth reads it as a lookup and `accept` writes it guarded, so two accepts at once cannot make two.
    uniqueIndex('uq_member_org_user').on(table.organizationId, table.userId),
  ],
)

export const invitation = pgTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    inviterId: text('inviter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    role: text('role'),
    status: text('status').notNull(),
    expiresAt: isoTimestamp('expires_at').notNull(),
    createdAt: isoTimestamp('created_at')
      .notNull()
      .default(sql`now()`),
    // When the person asked the inviter for a new one, after it expired (B2).
    askedForNewAt: isoTimestamp('asked_for_new_at'),
  },
  (table) => [index('idx_invitation_org_id').on(table.organizationId)],
)
