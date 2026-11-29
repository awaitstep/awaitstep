import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const user = sqliteTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: integer('emailVerified', { mode: 'boolean' }).notNull().default(false),
    image: text('image'),
    createdAt: text('createdAt').notNull(),
    updatedAt: text('updatedAt').notNull(),
    // When the person finished (or left) the first-run screens at /welcome; null until then.
    onboardedAt: text('onboardedAt'),
    twoFactorEnabled: integer('twoFactorEnabled', { mode: 'boolean' }).default(false),
    // Runs this install: may open Instance settings. Never set on Cloud.
    instanceOwner: integer('instanceOwner', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [index('idx_user_email').on(table.email)],
)

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: text('expiresAt').notNull(),
    token: text('token').notNull().unique(),
    createdAt: text('createdAt').notNull(),
    updatedAt: text('updatedAt').notNull(),
    ipAddress: text('ipAddress'),
    userAgent: text('userAgent'),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    activeOrganizationId: text('activeOrganizationId'),
    // When this session last proved a second step (a code or a passkey); null until then.
    confirmedAt: text('confirmedAt'),
  },
  (table) => [
    index('idx_session_user_id').on(table.userId),
    index('idx_session_token').on(table.token),
  ],
)

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('accountId').notNull(),
    providerId: text('providerId').notNull(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('accessToken'),
    refreshToken: text('refreshToken'),
    idToken: text('idToken'),
    accessTokenExpiresAt: text('accessTokenExpiresAt'),
    refreshTokenExpiresAt: text('refreshTokenExpiresAt'),
    scope: text('scope'),
    password: text('password'),
    createdAt: text('createdAt').notNull(),
    updatedAt: text('updatedAt').notNull(),
  },
  (table) => [index('idx_account_user_id').on(table.userId)],
)

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: text('expiresAt').notNull(),
    createdAt: text('createdAt'),
    updatedAt: text('updatedAt'),
  },
  (table) => [index('idx_verification_identifier').on(table.identifier)],
)

// How a self-hosted install works for everyone on it: one row, id `instance`.
// Instance owners change it on the Instance settings page; Cloud never reads it.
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
  // When the first-run instance setup was saved or skipped; null until then.
  setupAt: text('setup_at'),
  updatedAt: text('updated_at'),
  updatedBy: text('updated_by'),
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

// The authenticator app (better-auth two-factor): one row per person. The
// secret and recovery codes are encrypted; none of it leaves the API.
export const twoFactor = sqliteTable(
  'twoFactor',
  {
    id: text('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backupCodes').notNull(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    verified: integer('verified', { mode: 'boolean' }).default(true),
    failedVerificationCount: integer('failedVerificationCount').default(0),
    lockedUntil: text('lockedUntil'),
  },
  (table) => [uniqueIndex('idx_two_factor_user_id').on(table.userId)],
)

// Passkeys (better-auth passkey): a way to sign in, many per person.
export const passkey = sqliteTable(
  'passkey',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    publicKey: text('publicKey').notNull(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    credentialID: text('credentialID').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('deviceType').notNull(),
    backedUp: integer('backedUp', { mode: 'boolean' }).notNull(),
    transports: text('transports'),
    createdAt: text('createdAt'),
    aaguid: text('aaguid'),
  },
  (table) => [
    index('idx_passkey_user_id').on(table.userId),
    uniqueIndex('idx_passkey_credential_id').on(table.credentialID),
  ],
)

export const organization = sqliteTable('organization', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  metadata: text('metadata'),
  createdAt: text('createdAt').notNull(),
})

export const member = sqliteTable(
  'member',
  {
    id: text('id').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    organizationId: text('organizationId')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: text('createdAt').notNull(),
  },
  (table) => [
    index('idx_member_user_id').on(table.userId),
    index('idx_member_org_id').on(table.organizationId),
    // One row per person and organization: better-auth reads it as a lookup and `accept` writes it guarded, so two accepts at once cannot make two.
    uniqueIndex('uq_member_org_user').on(table.organizationId, table.userId),
  ],
)

export const invitation = sqliteTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    inviterId: text('inviterId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    organizationId: text('organizationId')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    role: text('role'),
    status: text('status').notNull(),
    expiresAt: text('expiresAt').notNull(),
    createdAt: text('createdAt').notNull(),
    // When the person asked the inviter for a new one, after it expired (B2).
    askedForNewAt: text('askedForNewAt'),
  },
  (table) => [index('idx_invitation_org_id').on(table.organizationId)],
)
