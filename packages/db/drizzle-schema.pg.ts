import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  index,
  uniqueIndex,
  primaryKey,
  customType,
  type AnyPgColumn,
  bigint,
  jsonb,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

export const envVars = pgTable(
  'env_vars',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull(),
    name: text('name').notNull(),
    value: text('value').notNull(),
    isSecret: boolean('is_secret').notNull().default(false),
    // A project's variable reaches every workspace, an organization's every
    // project, unless narrowed to the rows in env_var_workspaces / env_var_projects.
    allPlaces: boolean('all_places').notNull().default(true),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_env_vars_organization_name')
      .on(table.organizationId, table.name)
      .where(sql`project_id is null`),
    uniqueIndex('idx_env_vars_project_name')
      .on(table.projectId, table.name)
      .where(sql`project_id is not null and workspace_id is null`),
    uniqueIndex('idx_env_vars_workspace_name')
      .on(table.workspaceId, table.name)
      .where(sql`workspace_id is not null`),
    index('idx_env_vars_org_id').on(table.organizationId),
    index('idx_env_vars_project_id').on(table.projectId),
    index('idx_env_vars_workspace_id').on(table.workspaceId),
  ],
)

// Which workspaces a project's variable reaches, and which projects an
// organization's reaches, when `all_places` is off. A place with its own
// row of the same name is skipped by the resolved reads, listed or not.
export const envVarWorkspaces = pgTable(
  'env_var_workspaces',
  {
    envVarId: text('env_var_id')
      .notNull()
      .references(() => envVars.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.envVarId, table.workspaceId] }),
    index('idx_env_var_workspaces_workspace').on(table.workspaceId),
  ],
)

export const envVarProjects = pgTable(
  'env_var_projects',
  {
    envVarId: text('env_var_id')
      .notNull()
      .references(() => envVars.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.envVarId, table.projectId] }),
    index('idx_env_var_projects_project').on(table.projectId),
  ],
)

// Better-auth tables

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  onboardedAt: timestamp('onboarded_at', { mode: 'string' }),
  twoFactorEnabled: boolean('two_factor_enabled').default(false),
})

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { mode: 'string' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    activeOrganizationId: text('active_organization_id'),
    // When this session last proved a second step (a code or a passkey); null until then.
    confirmedAt: timestamp('confirmed_at', { mode: 'string' }),
  },
  (table) => [index('idx_session_user_id').on(table.userId)],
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
    accessTokenExpiresAt: timestamp('access_token_expires_at', { mode: 'string' }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { mode: 'string' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
  },
  (table) => [index('idx_account_user_id').on(table.userId)],
)

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).defaultNow(),
  },
  (table) => [index('idx_verification_identifier').on(table.identifier)],
)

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
    lockedUntil: timestamp('locked_until', { mode: 'string' }),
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
    createdAt: timestamp('created_at', { mode: 'string' }),
    aaguid: text('aaguid'),
  },
  (table) => [
    index('idx_passkey_user_id').on(table.userId),
    uniqueIndex('idx_passkey_credential_id').on(table.credentialID),
  ],
)

// Organization tables (better-auth organization plugin)

export const organization = pgTable('organization', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  metadata: text('metadata'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
})

export const member = pgTable(
  'member',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // No foreign key: deleting the organization leaves its rows to the
    // 90-day purge, so the evidence outlives whoever removed it.
    organizationId: text('organization_id').notNull(),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_member_user_id').on(table.userId),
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
    // No foreign key: deleting the organization leaves its rows to the
    // 90-day purge, so the evidence outlives whoever removed it.
    organizationId: text('organization_id').notNull(),
    role: text('role'),
    status: text('status').notNull(),
    expiresAt: timestamp('expires_at', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    askedForNewAt: timestamp('asked_for_new_at', { mode: 'string' }),
  },
  (table) => [
    index('idx_invitation_org_id').on(table.organizationId),
    // A deleted person takes the invitations they sent with them: found here.
    index('idx_invitation_inviter').on(table.inviterId),
    // "Waiting for you" finds a person's invitations by address, in whatever case it was written.
    index('idx_invitation_email_lower').on(sql`lower(${table.email})`),
  ],
)

// App tables

export const projects = pgTable(
  'projects',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    lockedBy: text('locked_by'),
    lockedAt: timestamp('locked_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idx_projects_org_slug').on(table.organizationId, table.slug)],
)

export const workspaces = pgTable(
  'workspaces',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    colour: text('colour').notNull().default('green'),
    createdBy: text('created_by'),
    lockedBy: text('locked_by'),
    lockedAt: timestamp('locked_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idx_workspaces_project_slug').on(table.projectId, table.slug)],
)

export const workflows = pgTable(
  'workflows',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    kind: text('kind', { enum: ['workflow', 'script'] })
      .notNull()
      .default('workflow'),
    currentVersionId: text('current_version_id'),
    envVars: text('env_vars'),
    triggerCode: text('trigger_code'),
    dependencies: text('dependencies'),
    deployConfig: text('deploy_config'),
    sharedBy: text('shared_by'),
    sharedAt: timestamp('shared_at', { mode: 'string' }),
    // Someone answered the offer to switch this workflow's names in code with "keep": it is not asked again.
    olderNamesKeptAt: timestamp('older_names_kept_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_workflows_project_id').on(table.projectId),
    index('idx_workflows_workspace_id').on(table.workspaceId),
    index('idx_workflows_created_by').on(table.createdBy),
  ],
)

export const workflowVersions = pgTable(
  'workflow_versions',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    ir: text('ir').notNull(),
    sourceMode: text('source_mode').notNull().default('generated'),
    source: text('source'),
    manifest: text('manifest'),
    baseGeneratedHash: text('base_generated_hash'),
    locked: integer('locked').notNull().default(0),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idx_workflow_version_unique').on(table.workflowId, table.version)],
)

export const connections = pgTable(
  'connections',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    createdBy: text('created_by').notNull(),
    provider: text('provider').notNull(),
    name: text('name').notNull(),
    credentials: text('credentials').notNull(),
    // B9: an account serves every project unless narrowed to the rows in
    // connection_projects; the token's health as Cloudflare last told it.
    allProjects: boolean('all_projects').notNull().default(true),
    tokenStatus: text('token_status').notNull().default('unchecked'),
    tokenExpiresAt: timestamp('token_expires_at', { mode: 'string' }),
    tokenCheckedAt: timestamp('token_checked_at', { mode: 'string' }),
    accountSuffix: text('account_suffix'),
    // The account the credentials deploy into, as the provider names it: a version lock holds on it,
    // through any connection to it. '' when the provider names none; null: not derived yet.
    accountId: text('account_id'),
    authKind: text('auth_kind'),
    canDeploy: boolean('can_deploy').notNull().default(true),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_connections_org_id').on(table.organizationId),
    index('idx_connections_created_by').on(table.createdBy),
    index('idx_connections_token_checked').on(table.tokenCheckedAt),
    index('idx_connections_project_id').on(table.projectId),
    // Rows not derived yet, and rows whose credentials can't be read (until a write stores their facts).
    index('idx_connections_facts_missing')
      .on(table.id)
      .where(sql`${table.authKind} is null or ${table.accountId} is null`),
  ],
)

export const connectionProjects = pgTable(
  'connection_projects',
  {
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.connectionId, table.projectId] }),
    index('idx_connection_projects_project').on(table.projectId),
  ],
)

export const projectConnections = pgTable(
  'project_connections',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    isDefault: boolean('is_default').notNull().default(false),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.connectionId] }),
    index('idx_project_connections_connection').on(table.connectionId),
    uniqueIndex('uq_project_connections_default')
      .on(table.projectId)
      .where(sql`is_default = true`),
  ],
)

export const workspaceConnections = pgTable(
  'workspace_connections',
  {
    workspaceId: text('workspace_id')
      .primaryKey()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    setBy: text('set_by'),
    setAt: timestamp('set_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [index('idx_workspace_connections_connection').on(table.connectionId)],
)

export const workflowRuns = pgTable(
  'workflow_runs',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    versionId: text('version_id').references(() => workflowVersions.id, {
      onDelete: 'set null',
    }),
    // The version's number, kept when the version itself is deleted.
    versionNumber: integer('version_number'),
    connectionId: text('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    instanceId: text('instance_id').notNull(),
    // The name the run was started under on the provider (the deploy's name for the workflow),
    // so a rename and redeploy later doesn't lose it. Null on runs from before it was kept.
    // How it was started ('dashboard' | 'api'), and the payload it was started with (JSON).
    // Null on runs from before they were kept.
    trigger: text('trigger'),
    params: text('params'),
    // A call's body type as sent, so Run again sends it the same way. Null means JSON.
    contentType: text('content_type'),
    // A function call's answer: its HTTP status and how long it took. Null for workflow runs.
    responseStatus: integer('response_status'),
    durationMs: integer('duration_ms'),
    deployedName: text('deployed_name'),
    status: text('status').notNull().default('queued'),
    output: text('output'),
    error: text('error'),
    generation: bigint('generation', { mode: 'number' }).notNull().default(0),
    instanceAt: bigint('instance_at', { mode: 'number' }).notNull().default(0),
    runRev: integer('run_rev').notNull().default(0),
    stepsRev: integer('steps_rev').notNull().default(0),
    // What the run's deliveries have said of its steps in all: how many rows, and the characters of their
    // names, outputs, and errors and tries. Each is at least what its steps hold, so a delivery that keeps
    // one within its limit fits without the steps being read. Null on a run from before these were kept,
    // and on any row written without them (there is no default): its steps are counted, as every run's were.
    stepsSaid: integer('steps_said'),
    stepNamesSaid: integer('step_names_said'),
    stepOutputsSaid: integer('step_outputs_said'),
    stepDetailsSaid: integer('step_details_said'),
    statusAt: bigint('status_at', { mode: 'number' }).notNull().default(0),
    controlAt: bigint('control_at', { mode: 'number' }).notNull().default(0),
    heardAt: bigint('heard_at', { mode: 'number' }),
    startedAt: text('started_at'),
    endedAt: text('ended_at'),
    endedBy: text('ended_by'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_workflow_runs_workflow_created').on(table.workflowId, table.createdAt),
    // A deleted version clears itself off its runs (the foreign key's set null): found here, not by
    // reading every run there is.
    index('idx_workflow_runs_version').on(table.versionId),
    index('idx_workflow_runs_created').on(table.createdAt),
    index('idx_workflow_runs_open')
      .on(table.createdAt)
      .where(sql`status not in ('complete', 'errored', 'terminated', 'lost')`),
    uniqueIndex('uq_workflow_runs_instance').on(
      table.connectionId,
      table.workflowId,
      table.instanceId,
    ),
  ],
)

export const runReportKeys = pgTable(
  'run_report_keys',
  {
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workflowId, table.connectionId] }),
    // A deleted account takes its report keys with it: found here.
    index('idx_run_report_keys_connection').on(table.connectionId),
  ],
)

export const workflowRunSteps = pgTable(
  'workflow_run_steps',
  {
    id: text('id').notNull(),
    runId: text('run_id')
      .notNull()
      .references(() => workflowRuns.id, { onDelete: 'cascade' }),
    nodeId: text('node_id'),
    stepName: text('step_name').notNull(),
    kind: text('kind').notNull(),
    stepIndex: integer('step_index').notNull().default(1),
    status: text('status').notNull(),
    attemptCount: integer('attempt_count').notNull().default(1),
    error: text('error'),
    startedAt: text('started_at'),
    endedAt: text('ended_at'),
    // What the step returned (JSON text), cut at the stored size; read one step at a time.
    output: text('output'),
    outputTruncated: integer('output_truncated').notNull().default(0),
    // Each try, oldest first: [{ start, end, error }] as JSON text.
    attempts: text('attempts'),
    waitUntil: text('wait_until'),
    rev: integer('rev').notNull().default(0),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    // A step is known by its place in its run: that is its key. Its `id` is what a page names it by, read
    // within its run, and carries no index of its own: every step would pay a written row for one.
    primaryKey({ columns: [table.runId, table.stepName, table.kind, table.stepIndex] }),
  ],
)

export const installedNodes = pgTable(
  'installed_nodes',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    nodeId: text('node_id').notNull(),
    version: text('version').notNull(),
    bundle: text('bundle').notNull(),
    installedBy: text('installed_by').notNull(),
    installedAt: timestamp('installed_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idx_installed_nodes_org_node').on(table.organizationId, table.nodeId)],
)

export const deployments = pgTable(
  'deployments',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    versionId: text('version_id').references(() => workflowVersions.id, {
      onDelete: 'set null',
    }),
    // The version's number, kept when the version itself is deleted.
    versionNumber: integer('version_number'),
    connectionId: text('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    serviceName: text('service_name').notNull(),
    serviceUrl: text('service_url'),
    deployedName: text('deployed_name'),
    entryClass: text('entry_class'),
    status: text('status').notNull().default('success'),
    error: text('error'),
    configSnapshot: text('config_snapshot'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    // When it was taken down from its account, and by whom (a user id): the row stays as history.
    takenDownAt: timestamp('taken_down_at', { mode: 'string' }),
    takenDownBy: text('taken_down_by'),
    startedAt: timestamp('started_at', { mode: 'string' }),
    cancelledBy: text('cancelled_by'),
    cancelledAt: timestamp('cancelled_at', { mode: 'string' }),
  },
  (table) => [
    // One workflow's deploys, newest first: its history reads a page from the new end.
    index('idx_deployments_workflow_created').on(table.workflowId, table.createdAt),
    index('idx_deployments_workflow_version').on(table.workflowId, table.versionId),
    // A workflow's deploys on one account by state, in the order they settled: the newest
    // successful one is what is live there, found by one seek (call targets, deploy resolution).
    index('idx_deployments_workflow_connection_status').on(
      table.workflowId,
      table.connectionId,
      table.status,
      table.createdAt,
    ),
    // An account's deploys by state, in the order they settled: the accounts list counts them and
    // reads the latest, and every "still deployed with this account" check looks here.
    index('idx_deployments_connection_status').on(
      table.connectionId,
      table.status,
      table.createdAt,
    ),
    // A deleted version clears itself off its deploys (the foreign key's set null): found by
    // version, not by reading every deploy.
    index('idx_deployments_version').on(table.versionId),
    uniqueIndex('uq_deployments_workflow_in_flight')
      .on(table.workflowId)
      .where(sql`status in ('deploying', 'uploading', 'cancelling')`),
  ],
)

export const workflowTestDatabases = pgTable(
  'workflow_test_databases',
  {
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    // The binding's name in the workflow, as step code reads it (`env.HYPERDRIVE`).
    binding: text('binding').notNull(),
    // The connection string test sessions use for it, encrypted: only a session's start reads it.
    connection: text('connection').notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
    updatedBy: text('updated_by'),
  },
  (table) => [primaryKey({ columns: [table.workflowId, table.binding] })],
)

export const deploymentConfigs = pgTable(
  'deployment_configs',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    config: text('config').notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
    updatedBy: text('updated_by'),
  },
  (table) => [
    uniqueIndex('idx_deployment_configs_workflow_connection').on(
      table.workflowId,
      table.connectionId,
    ),
    // A deleted account takes its settings with it: found here.
    index('idx_deployment_configs_connection').on(table.connectionId),
  ],
)

export const apiKeys = pgTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    level: text('level').notNull(),
    parentKeyId: text('parent_key_id').references((): AnyPgColumn => apiKeys.id, {
      onDelete: 'cascade',
    }),
    createdBy: text('created_by').notNull(),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    keyPrefix: text('key_prefix').notNull(),
    keySuffix: text('key_suffix'),
    scopes: text('scopes').notNull(),
    permissions: text('permissions').notNull().default('{}'),
    expiresAt: timestamp('expires_at', { mode: 'string' }),
    lastUsedAt: timestamp('last_used_at', { mode: 'string' }),
    revokedAt: timestamp('revoked_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    source: text('source').notNull().default('key'),
    oauthClientId: text('oauth_client_id'),
    oauthSessionId: text('oauth_session_id'),
  },
  (table) => [
    index('idx_api_keys_oauth_session').on(table.oauthSessionId),
    index('idx_api_keys_oauth_client').on(table.oauthClientId, table.createdBy),
    index('idx_api_keys_organization_id').on(table.organizationId),
    index('idx_api_keys_parent_key_id').on(table.parentKeyId),
  ],
)

export const apiKeyProjects = pgTable(
  'api_key_projects',
  {
    keyId: text('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    revokedAt: timestamp('revoked_at', { mode: 'string' }),
  },
  (table) => [
    primaryKey({ columns: [table.keyId, table.projectId] }),
    index('idx_api_key_projects_project').on(table.projectId),
  ],
)

export const apiKeyWorkspaces = pgTable(
  'api_key_workspaces',
  {
    keyId: text('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    revokedAt: timestamp('revoked_at', { mode: 'string' }),
  },
  (table) => [
    primaryKey({ columns: [table.keyId, table.workspaceId] }),
    index('idx_api_key_workspaces_workspace').on(table.workspaceId),
  ],
)

export const workflowFiles = pgTable(
  'workflow_files',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    source: text('source').notNull(),
    hash: text('hash').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idx_workflow_files_path').on(table.workflowId, table.path)],
)

export const testSessions = pgTable(
  'test_sessions',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id').references(() => workflows.id, { onDelete: 'set null' }),
    versionId: text('version_id').references(() => workflowVersions.id, {
      onDelete: 'set null',
    }),
    userId: text('user_id').notNull(),
    runtime: text('runtime', { enum: ['sandbox', 'node', 'managed'] }).notNull(),
    containerId: text('container_id').notNull(),
    processId: text('process_id'),
    port: integer('port'),
    slot: integer('slot').notNull().default(0),
    status: text('status', { enum: ['starting', 'running', 'stopped', 'failed'] })
      .notNull()
      .default('starting'),
    error: text('error'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { mode: 'string' }).notNull().defaultNow(),
    stoppedAt: timestamp('stopped_at', { mode: 'string' }),
    files: text('files'),
    sourceHash: text('source_hash'),
    schedules: text('schedules'),
    schedulesUntil: bigint('schedules_until', { mode: 'number' }),
  },
  (table) => [
    index('idx_test_sessions_user_status').on(table.userId, table.status),
    index('idx_test_sessions_status_last_used').on(table.status, table.lastUsedAt),
    // The per-project quota counts a window of a workflow's sessions on
    // every start; without this it reads every session the project ever had.
    index('idx_test_sessions_workflow_created').on(table.workflowId, table.createdAt),
    // A deleted version clears itself off its sessions (the foreign key's set null).
    index('idx_test_sessions_version').on(table.versionId),
    uniqueIndex('idx_test_sessions_live_slot')
      .on(table.userId, table.slot)
      .where(sql`${table.status} in ('starting', 'running')`),
  ],
)

// Access below the organization (B2): project and workspace roles, where an
// invitation leads, and a Viewer's edit-access requests.

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['admin', 'member'] }).notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    index('idx_project_members_user_id').on(table.userId),
  ],
)

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['admin', 'editor', 'viewer'] }).notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index('idx_workspace_members_user_id').on(table.userId),
  ],
)

export const invitationPlaces = pgTable(
  'invitation_places',
  {
    id: text('id').primaryKey(),
    invitationId: text('invitation_id')
      .notNull()
      .references(() => invitation.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
  },
  (table) => [
    index('idx_invitation_places_invitation_id').on(table.invitationId),
    // A deleted project or workspace takes the places invited to with it: found here.
    index('idx_invitation_places_project').on(table.projectId),
    index('idx_invitation_places_workspace').on(table.workspaceId),
  ],
)

export const accessRequests = pgTable(
  'access_requests',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    toUserId: text('to_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['pending', 'approved', 'declined'] })
      .notNull()
      .default('pending'),
    alreadyEditing: boolean('already_editing').notNull().default(false),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { mode: 'string' }),
    decidedBy: text('decided_by'),
  },
  (table) => [
    index('idx_access_requests_workspace_id').on(table.workspaceId),
    index('idx_access_requests_user_id').on(table.userId),
    index('idx_access_requests_to_user_id').on(table.toUserId),
    uniqueIndex('uq_access_requests_pending')
      .on(table.workspaceId, table.userId)
      .where(sql`status = 'pending'`),
  ],
)

// The organization's audit log (B7). No id carries a foreign key: a row
// outlives what it names, and deleting a project is itself an event. Words and names are snapshots, written once.
export const auditEvents = pgTable(
  'audit_events',
  {
    id: text('id').primaryKey(),
    // No foreign key: deleting the organization leaves its rows to the
    // 90-day purge, so the evidence outlives whoever removed it.
    organizationId: text('organization_id').notNull(),
    projectId: text('project_id'),
    workspaceId: text('workspace_id'),
    level: text('level', { enum: ['organization', 'project', 'workspace'] }).notNull(),
    kind: text('kind', {
      enum: ['danger', 'key', 'access', 'deploy', 'auth', 'lock'],
    }).notNull(),
    event: text('event').notNull(),
    actorType: text('actor_type', { enum: ['user', 'key'] }).notNull(),
    actorId: text('actor_id').notNull(),
    actorName: text('actor_name').notNull(),
    // A person's address at the time (null for a key): names are theirs to choose.
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    target: text('target').notNull(),
    detail: text('detail').notNull().default(''),
    // The facts the words came from, as JSON. Never a secret value.
    meta: text('meta').notNull().default('{}'),
    // Masked when written (`81.2.69.x`); the full address is never kept.
    ip: text('ip'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_events_org_created').on(table.organizationId, table.createdAt, table.id),
    index('idx_audit_events_actor_event').on(table.actorId, table.event, table.createdAt),
    index('idx_audit_events_created').on(table.createdAt),
  ],
)

// The Inbox (B8): one row per recipient. Places carry no foreign key — the
// Inbox names what is gone as gone — but a request row goes with its request.
export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: ['failure', 'request', 'expiry', 'people', 'deploy'],
    }).notNull(),
    event: text('event').notNull(),
    // What repeats fold into: one row per person and key.
    groupKey: text('group_key').notNull(),
    projectId: text('project_id'),
    workspaceId: text('workspace_id'),
    accessRequestId: text('access_request_id').references(() => accessRequests.id, {
      onDelete: 'cascade',
    }),
    // The facts the sentence is written from, as JSON: names as they were.
    meta: text('meta').notNull().default('{}'),
    count: integer('count').notNull().default(1),
    needsAction: boolean('needs_action').notNull().default(false),
    readAt: timestamp('read_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_notifications_user_group').on(table.userId, table.groupKey),
    index('idx_notifications_inbox').on(table.organizationId, table.userId, table.updatedAt),
    index('idx_notifications_updated').on(table.updatedAt),
    index('idx_notifications_access_request').on(table.accessRequestId),
  ],
)

// When each person last closed What's new: the notes are the same everywhere.
export const releaseVisits = pgTable('release_visits', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  seenAt: timestamp('seen_at', { mode: 'string' }).notNull(),
  // The notes that visit showed (ids, as JSON): later ones are new to them.
  seenIds: text('seen_ids').notNull().default('[]'),
})

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
})

// Uploaded photos and logos: whose each is; `data` only for the database store.
export const images = pgTable(
  'image',
  {
    id: text('id').primaryKey(),
    ownerKind: text('owner_kind', { enum: ['user', 'org'] }).notNull(),
    ownerId: text('owner_id').notNull(),
    contentType: text('content_type').notNull(),
    bytesLen: integer('bytes_len').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    data: bytea('data'),
    // Set once the row is claimed for deletion: no owner may point at it after.
    discardedAt: timestamp('discarded_at', { mode: 'string' }),
  },
  (table) => [
    index('idx_image_owner').on(table.ownerKind, table.ownerId),
    index('idx_image_created').on(table.createdAt),
  ],
)

// The Library: reusable modules and custom nodes, owned by a workspace (usable
// only there) or, workspace_id null, by the project (usable in all its workspaces).
export const libraryItems = pgTable(
  'library_items',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['module', 'node'] }).notNull(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    // A deleted workspace takes its items with it (the foreign key's cascade): found here.
    index('idx_library_items_workspace').on(table.workspaceId),
    // One slug per kind per owner; a project item's owner is the project ('').
    uniqueIndex('idx_library_items_slug').on(
      table.projectId,
      sql`coalesce(${table.workspaceId}, '')`,
      table.kind,
      table.slug,
    ),
  ],
)

/** The working copy: what Save writes and no consumer ever sees. */
export const libraryItemFiles = pgTable(
  'library_item_files',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => libraryItems.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    source: text('source').notNull(),
    hash: text('hash').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idx_library_item_files_path').on(table.itemId, table.path)],
)

/** A published version: immutable, at most three kept per item. */
export const libraryVersions = pgTable(
  'library_versions',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => libraryItems.id, { onDelete: 'cascade' }),
    version: text('version').notNull(),
    // Publish order; the version text rises with it.
    seq: integer('seq').notNull(),
    // JSON [{ path, source, hash, size }], paths relative to the version.
    files: text('files').notNull(),
    // JSON array of the module slugs the version imports.
    imports: text('imports').notNull().default('[]'),
    publishedBy: text('published_by'),
    publishedAt: timestamp('published_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_library_versions_version').on(table.itemId, table.version),
    uniqueIndex('idx_library_versions_seq').on(table.itemId, table.seq),
  ],
)

/**
 * What a consumer imports or places: a module by the slug its code imports
 * (resolved when read, so a module created or shadowed later is
 * judged as a deploy would judge it), or a custom node by its id. The
 * consumer is a workflow or another library item; its delete cascades.
 */
export const libraryUsages = pgTable(
  'library_usages',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id').references(() => workflows.id, { onDelete: 'cascade' }),
    consumerItemId: text('consumer_item_id').references((): AnyPgColumn => libraryItems.id, {
      onDelete: 'cascade',
    }),
    // `#modules/<slug>`: a module import.
    slug: text('slug'),
    // A custom node the consumer places on its canvas.
    nodeId: text('node_id').references((): AnyPgColumn => libraryItems.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_library_usages_workflow').on(table.workflowId),
    index('idx_library_usages_consumer_item').on(table.consumerItemId),
    index('idx_library_usages_slug').on(table.slug),
    index('idx_library_usages_node').on(table.nodeId),
    uniqueIndex('idx_library_usages_pair').on(
      sql`coalesce(${table.workflowId}, '')`,
      sql`coalesce(${table.consumerItemId}, '')`,
      sql`coalesce(${table.slug}, '')`,
      sql`coalesce(${table.nodeId}, '')`,
    ),
  ],
)

/** Which library versions a deployment bundled; the text outlives the version row. */
export const deploymentLibraryVersions = pgTable(
  'deployment_library_versions',
  {
    deploymentId: text('deployment_id')
      .notNull()
      .references(() => deployments.id, { onDelete: 'cascade' }),
    itemId: text('item_id').notNull(),
    slug: text('slug').notNull(),
    version: text('version').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.deploymentId, table.itemId] }),
    index('idx_deployment_library_versions_item').on(table.itemId),
  ],
)

/** Which workflows and functions each one calls; both sides cascade. */
export const workflowCalls = pgTable(
  'workflow_calls',
  {
    callerWorkflowId: text('caller_workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    targetWorkflowId: text('target_workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.callerWorkflowId, table.targetWorkflowId] }),
    index('idx_workflow_calls_target').on(table.targetWorkflowId),
  ],
)

// Agent apps signing people in (better-auth's jwt, oauth-provider and mcp
// plugins). See the SQLite schema; here lists are text arrays and JSON values
// jsonb, as better-auth's Postgres adapter writes them.

export const jwks = pgTable('jwks', {
  id: text('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
  expiresAt: timestamp('expires_at', { mode: 'string' }),
  alg: text('alg'),
  crv: text('crv'),
})

export const oauthClient = pgTable(
  'oauth_client',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: boolean('disabled'),
    skipConsent: boolean('skip_consent'),
    enableEndSession: boolean('enable_end_session'),
    subjectType: text('subject_type'),
    scopes: text('scopes').array(),
    clientCredentialsScopes: text('client_credentials_scopes').array(),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { mode: 'string' }),
    updatedAt: timestamp('updated_at', { mode: 'string' }),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts').array(),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').array().notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types').array(),
    responseTypes: text('response_types').array(),
    requirePKCE: boolean('require_pkce'),
    dpopBoundAccessTokens: boolean('dpop_bound_access_tokens'),
    referenceId: text('reference_id'),
    metadata: jsonb('metadata'),
  },
  (table) => [index('idx_oauth_client_user').on(table.userId)],
)

export const oauthResource = pgTable('oauth_resource', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required'),
  disabled: boolean('disabled'),
  createdAt: timestamp('created_at', { mode: 'string' }),
  updatedAt: timestamp('updated_at', { mode: 'string' }),
  policyVersion: integer('policy_version'),
  metadata: jsonb('metadata'),
})

export const oauthClientResource = pgTable(
  'oauth_client_resource',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { mode: 'string' }),
  },
  (table) => [
    index('idx_oauth_client_resource_client').on(table.clientId),
    index('idx_oauth_client_resource_resource').on(table.resourceId),
  ],
)

export const oauthRefreshToken = pgTable(
  'oauth_refresh_token',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    expiresAt: timestamp('expires_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { mode: 'string' }),
    revoked: timestamp('revoked', { mode: 'string' }),
    rotatedAt: timestamp('rotated_at', { mode: 'string' }),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: timestamp('rotation_replay_expires_at', { mode: 'string' }),
    authTime: timestamp('auth_time', { mode: 'string' }),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (table) => [
    index('idx_oauth_refresh_client').on(table.clientId),
    index('idx_oauth_refresh_session').on(table.sessionId),
    index('idx_oauth_refresh_user').on(table.userId),
    index('idx_oauth_refresh_code').on(table.authorizationCodeId),
    index('idx_oauth_refresh_expires').on(table.expiresAt),
  ],
)

export const oauthAccessToken = pgTable(
  'oauth_access_token',
  {
    id: text('id').primaryKey(),
    token: text('token').unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    refreshId: text('refresh_id').references(() => oauthRefreshToken.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { mode: 'string' }),
    revoked: timestamp('revoked', { mode: 'string' }),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (table) => [
    index('idx_oauth_access_client').on(table.clientId),
    index('idx_oauth_access_session').on(table.sessionId),
    index('idx_oauth_access_user').on(table.userId),
    index('idx_oauth_access_refresh').on(table.refreshId),
    index('idx_oauth_access_code').on(table.authorizationCodeId),
    index('idx_oauth_access_expires').on(table.expiresAt),
  ],
)

export const oauthConsent = pgTable(
  'oauth_consent',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }),
    updatedAt: timestamp('updated_at', { mode: 'string' }),
  },
  (table) => [
    index('idx_oauth_consent_client').on(table.clientId),
    index('idx_oauth_consent_user').on(table.userId),
  ],
)

export const oauthClientAssertion = pgTable(
  'oauth_client_assertion',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { mode: 'string' }).notNull(),
  },
  (table) => [index('idx_oauth_client_assertion_expires').on(table.expiresAt)],
)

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
    lastSentAt: timestamp('last_sent_at', { mode: 'string' }),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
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
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    deadline: timestamp('deadline', { mode: 'string' }).notNull(),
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
    nextAt: timestamp('next_at', { mode: 'string' }),
    error: text('error'),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.channelId] }),
    index('idx_notification_deliveries_due')
      .on(table.nextAt)
      .where(sql`next_at is not null`),
    index('idx_notification_deliveries_channel').on(table.channelId, table.createdAt),
  ],
)

// Whether an organization's Assistant is off. No row: it is on.
export const assistantSettings = pgTable('assistant_settings', {
  organizationId: text('organization_id')
    .primaryKey()
    .references(() => organization.id, { onDelete: 'cascade' }),
  off: boolean('off').notNull().default(false),
})

// The models an organization's Assistant can use. None: the instance's own, when it has one.
export const assistantModels = pgTable(
  'assistant_models',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    // What people know it by: a provider can be there more than once.
    name: text('name').notNull().default(''),
    provider: text('provider').notNull(),
    // A JSON array of names; the first answers unless another is picked.
    models: text('models').notNull(),
    // Set for a provider without an address of its own.
    address: text('address'),
    // Encrypted, and never read by a page. Null for an address that needs none.
    key: text('key'),
    keySetBy: text('key_set_by').references(() => user.id, { onDelete: 'set null' }),
    keySetAt: timestamp('key_set_at', { mode: 'string' }),
    // A new one with every save, so an edit of an older one is refused.
    revision: text('revision').notNull(),
    // Connected, but not to be used: its key and models are kept.
    off: boolean('off').notNull().default(false),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_assistant_models_name').on(table.organizationId, sql`lower(${table.name})`),
  ],
)

// One person's conversation with the Assistant, in one organization.
export const assistantChats = pgTable(
  'assistant_chats',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // The workflow it was last about.
    workflowId: text('workflow_id').references(() => workflows.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
    // All its answers used, added up as they come in; null until one was counted.
    // Cached tokens and cache writes are part of the input.
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    cachedTokens: bigint('cached_tokens', { mode: 'number' }),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    // What was looked up and done for its messages was let go, as nobody wrote in it for a while.
    trimmed: boolean('trimmed').notNull().default(false),
  },
  (table) => [
    index('idx_assistant_chats_person').on(table.organizationId, table.userId, table.updatedAt),
    index('idx_assistant_chats_user').on(table.userId),
    index('idx_assistant_chats_workflow').on(table.workflowId),
    index('idx_assistant_chats_idle')
      .on(table.updatedAt)
      .where(sql`not trimmed`),
  ],
)

// What the Assistant used in one organization on one day (UTC), a row per
// connection, model and workflow: running totals, so no answer has a row of its own.
export const assistantUsage = pgTable(
  'assistant_usage',
  {
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    day: text('day').notNull(),
    // No foreign keys: what was used stays when either is deleted. Empty for the
    // instance's model, and for a chat about no workflow.
    connectionId: text('connection_id').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    workflowId: text('workflow_id').notNull(),
    // What the connection was called.
    name: text('name').notNull(),
    // Null while the provider sent no counts.
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    cachedTokens: bigint('cached_tokens', { mode: 'number' }),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
  },
  (table) => [
    primaryKey({
      name: 'pk_assistant_usage',
      columns: [
        table.organizationId,
        table.day,
        table.connectionId,
        table.provider,
        table.model,
        table.workflowId,
      ],
    }),
    index('idx_assistant_usage_day').on(table.day),
  ],
)

// One message of the person, and the work that answers it.
export const assistantTurns = pgTable(
  'assistant_turns',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => assistantChats.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    text: text('text').notNull(),
    status: text('status', { enum: ['running', 'done', 'stopped', 'failed'] }).notNull(),
    // Why it stopped or failed: a fixed code the page has words for.
    reason: text('reason'),
    // The page it was asked on, and what the model is told of it: JSON.
    place: text('place').notNull(),
    // When the work last said it is still going: silent for long enough, it is dead.
    heardAt: timestamp('heard_at', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_assistant_turns_seq').on(table.chatId, table.seq),
    uniqueIndex('uq_assistant_turns_running')
      .on(table.chatId)
      .where(sql`status = 'running'`),
  ],
)

// What was said and done in a turn, in order, as the model is sent it again.
export const assistantRounds = pgTable(
  'assistant_rounds',
  {
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurns.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    // JSON: the answer's text and tool calls, or the tools' results.
    content: text('content').notNull(),
    // The provider's own form of an answer, only for the same model again: which one, and JSON.
    nativeFor: text('native_for'),
    native: text('native'),
    // What its page shows of it, JSON: a page never reads the tools' answers.
    shown: text('shown').notNull(),
  },
  (table) => [primaryKey({ columns: [table.turnId, table.seq] })],
)

// A workflow's draft as it was before a turn first changed it. The newest per
// person and workflow: an older one could not be put back.
export const assistantUndo = pgTable(
  'assistant_undo',
  {
    id: text('id').primaryKey(),
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurns.id, { onDelete: 'cascade' }),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    // `mixed`: someone else changed the draft between two of the turn's changes.
    state: text('state', { enum: ['kept', 'undone', 'mixed'] }).notNull(),
    // The draft an undo (or then a redo) puts back: its version row and its
    // project files, as JSON. What it replaces takes its place here.
    content: text('content').notNull(),
    // Which state of the draft this row last left: another one means it changed since.
    stamp: text('stamp').notNull(),
    // The press that last put it back.
    claim: text('claim'),
  },
  (table) => [
    uniqueIndex('uq_assistant_undo_turn').on(table.turnId, table.workflowId),
    index('idx_assistant_undo_workflow').on(table.workflowId),
  ],
)

// What the Assistant would change in a workflow for one person, who hasn't kept or
// discarded all of it yet: only what differs, read on top of the workflow as saved.
export const assistantProposals = pgTable(
  'assistant_proposals',
  {
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // The message that last changed it. Null once its chat is gone: the changes outlive it.
    turnId: text('turn_id').references(() => assistantTurns.id, { onDelete: 'set null' }),
    // The changed nodes, edges and files, each with a hash of what it replaces: JSON.
    content: text('content').notNull(),
    // What a chat lists of it: each change by name, and what became of it. JSON.
    changes: text('changes').notNull(),
    // A new one with every write, so a write or a press on an older one is refused.
    revision: text('revision').notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workflowId, table.userId] }),
    index('idx_assistant_proposals_user').on(table.userId),
    index('idx_assistant_proposals_turn').on(table.turnId),
  ],
)

// Something the Assistant asked for that only the person's press carries out.
export const assistantActions = pgTable(
  'assistant_actions',
  {
    id: text('id').primaryKey(),
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurns.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: ['deploy', 'run', 'test', 'take-down', 'delete', 'variables', 'publish'],
    }).notNull(),
    // The workflow, or the Library item a `publish` is of. No foreign key: a
    // deleted workflow's card still says it was deleted.
    targetId: text('target_id').notNull(),
    // What the tool is called with, and what the card says: JSON, from our own data.
    input: text('input').notNull(),
    facts: text('facts').notNull(),
    // All it ships, as it was when it was asked for: another one means it is out of date.
    stamp: text('stamp').notNull(),
    status: text('status', {
      enum: ['waiting', 'working', 'done', 'failed', 'cancelled'],
    }).notNull(),
    // How it went: JSON.
    result: text('result'),
    expiresAt: timestamp('expires_at', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).notNull(),
    pressedAt: timestamp('pressed_at', { mode: 'string' }),
  },
  (table) => [index('idx_assistant_actions_turn').on(table.turnId, table.createdAt)],
)
