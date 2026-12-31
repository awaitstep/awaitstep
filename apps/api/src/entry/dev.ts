import { recordAccountEvent, recordOrganizationUpdate, recordSignIn } from '../lib/audit.js'
import { auditAlerting } from '../lib/audit-alerts.js'
import { secondStepCheck } from '../lib/confirm-state.js'
import { createSelfHostExtension } from '../self-host/index.js'
import { migrateInstanceTables } from '../self-host/migrate-fs.js'
import { migrateWithForeignKeysOff } from '../lib/sqlite-migrations.js'
import { maintenanceOptionsFromEnv, startMaintenanceLoop } from '../lib/maintenance.js'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { DrizzleDatabaseAdapter, schema } from '@awaitstep/db'
import { organizationCreated } from '../lib/extension-hooks.js'
import { createApp, createAuth } from '../index.js'
import { appPolicyOf } from '../lib/access-policy.js'
import { loadExtensionsPackage, EXTENSIONS_PACKAGE } from '../lib/extensions-package-fs.js'
import { accountProvidersOf, type AuthOptions } from '../auth/config.js'
import { parseAppOrigins } from '../lib/app-origins.js'
import { createInProcessLocalDevHost } from '../lib/local-dev-host.js'
import { createTokenCrypto } from '../lib/token-crypto.js'
import { createLogger } from '../lib/logger.js'
import { imageStoreFromEnv } from '../lib/image-store-env.js'
import { discardOwnerImages } from '../lib/images.js'
import { clientIpPolicyFromEnv } from '../lib/client-ip.js'
import { loadNodeRegistry } from '../lib/node-registry-fs.js'
import { createRemoteNodeRegistry } from '../lib/remote-node-registry.js'
import { ACCESS_REASONS, deleteBlockedReason, ownedOrganizationsProblem } from '@awaitstep/ir'
import { createAppEmails, createEmailService, type EmailService } from '../lib/email.js'
import { checkEmail, emailTransportFromEnv } from './serve-email.js'
import { createMagicLinkSender, logEmailLinksFromEnv } from '../lib/magic-link-sender.js'
import { authSecretFrom } from '../lib/auth-secret.js'
import { devAuthSecret } from './dev-auth-secret.js'
import { runReportsAt } from '../lib/run-report-address.js'
import {
  NodeWranglerDeployer,
  NodeTestSessionRunner,
  clearLeftNodeTestSessions,
} from '@awaitstep/provider-cloudflare'
import { testSessionLimitsFromEnv } from '../lib/test-session-env.js'
import { nodeLimitFromEnv } from '../lib/node-limit.js'
import { abandonStaleNodeSessions, startTestSessionReaper } from '../lib/test-sessions.js'
import { resolveTestSessionLimits } from '../lib/test-session-policy.js'
import { cloudflareOAuthFromEnv } from '../lib/cloudflare-oauth-config.js'
import { createConnectionRefresh } from '../lib/connection-refresh.js'
import { publicFetch } from './public-fetch.js'
import { startAlertLoop } from '../lib/alerts/index.js'
import { notificationAlerts } from './serve-alerts.js'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { agentMcpDeps, agentOAuthProvider, agentSignInBlocked } from '../mcp/agent-sign-in.js'

const DEFAULT_REGISTRY_URL = 'https://raw.githubusercontent.com/awaitstep/awaitstep/main/registry'

const sqlite = new Database('awaitstep.db')
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('foreign_keys = ON')

const sqliteSchema = schema.sqlite
const drizzleDb = drizzle(sqlite, { schema: sqliteSchema })

// Run migrations
const __dirname = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = resolve(__dirname, '../../../../packages/db/drizzle/sqlite')
migrateWithForeignKeysOff(sqlite, () => migrate(drizzleDb, { migrationsFolder }))

async function start() {
  const tokenEncryptionKey = process.env['TOKEN_ENCRYPTION_KEY']
  if (!tokenEncryptionKey) {
    throw new Error('TOKEN_ENCRYPTION_KEY is required. Generate with: openssl rand -hex 32')
  }
  const tokenCrypto = await createTokenCrypto(tokenEncryptionKey)
  const betterStackToken = process.env['BETTERSTACK_SOURCE_TOKEN']
  const betterStackEndpoint = process.env['BETTERSTACK_ENDPOINT']
  const logger = createLogger(
    'app',
    betterStackToken && betterStackEndpoint
      ? { sourceToken: betterStackToken, endpoint: betterStackEndpoint }
      : undefined,
  )
  const isDev = process.env['NODE_ENV'] !== 'production'
  // Same order as the Node image and the dashboard's server side (node-api-base.ts).
  const port = Number(process.env['API_PORT'] || process.env['PORT'] || 8080)
  // The dashboard's address: Vite on 3000 sends /api here.
  const baseURL = process.env['BETTER_AUTH_URL'] ?? 'http://localhost:3000'
  // Before the adapter: reading a connection renews a stale OAuth access token.
  const cloudflareOAuth = cloudflareOAuthFromEnv(process.env, {
    baseURL,
    isDev,
    originConfigured: Boolean(process.env['BETTER_AUTH_URL'] || process.env['WEB_URL']),
    stubOrigin: `http://localhost:${port}`,
  })
  const db = new DrizzleDatabaseAdapter(drizzleDb, sqliteSchema, {
    tokenCrypto,
    refreshConnection: createConnectionRefresh(cloudflareOAuth),
  })
  const imageStore = imageStoreFromEnv(process.env, db)

  const authSecret = authSecretFrom(process.env['BETTER_AUTH_SECRET'])
  if (!authSecret && !isDev) {
    throw new Error('BETTER_AUTH_SECRET is required in production')
  }
  // Dev accepts a comma-separated CORS_ORIGIN list so the web app can run on
  // other addresses (a LAN address, a tunnel) and still pass auth's
  // trusted-origin checks. Any address but BETTER_AUTH_URL's makes sign-in
  // follow the request's host, which agent apps can't use.
  const corsOrigins = parseAppOrigins(process.env['CORS_ORIGIN'] ?? 'http://localhost:3000')
  const appName = process.env['APP_NAME']
  // The web app's origin, for invite links: the first CORS origin is the Vite dev server.
  const webUrl = (process.env['WEB_URL'] || corsOrigins[0]) ?? baseURL
  // The dev server is its own inbox: links are logged unless LOG_EMAIL_LINKS=0.
  // Not by default when the log goes to BetterStack: a sign-in link there is
  // a sign-in for anyone who can read that source.
  const logLinks = logEmailLinksFromEnv(
    process.env['LOG_EMAIL_LINKS'],
    isDev && !(betterStackToken && betterStackEndpoint),
  )
  const transport = emailTransportFromEnv(process.env, (message) => logger.warn(message))
  const emailService: EmailService | null = transport
    ? createEmailService({ transport, appName, appUrl: webUrl })
    : null
  const magicLinks = createMagicLinkSender({
    service: emailService,
    logLinks,
    logLink: (message) => logger.warnAsIs(message),
  })
  const sendMagicLink = magicLinks.send
  logger[magicLinks.notice.level](magicLinks.notice.message)
  checkEmail(transport, logger)
  // A workspace that wraps this repo plugs its features in by linking the
  // extensions package; a plain clone is a self-hosted install, with its own
  // Instance settings — tables, routes and rules a wrapping build never gets.
  // Judged as the web build judges it: by the package being there, not by
  // what it exports.
  const linked = await loadExtensionsPackage()
  const selfHosted = !linked.linked
  if (selfHosted)
    await migrateInstanceTables(drizzleDb, 'sqlite', resolve(__dirname, '../../../..'))
  const extensions = selfHosted
    ? [
        createSelfHostExtension({
          db,
          drizzle: drizzleDb,
          dialect: 'sqlite',
          ownerEmails: process.env['INSTANCE_OWNER_EMAIL'],
          hasCloudflareOAuth: Boolean(cloudflareOAuth),
          tokenCrypto,
        }),
      ]
    : linked.extensions
  const policy = appPolicyOf(extensions)
  // Agent apps sign in through OAuth and reach the MCP endpoint, where the
  // address allows it.
  const hosts = corsOrigins.map((origin) => new URL(origin).host)
  const agentsBlocked = agentSignInBlocked(baseURL, hosts)
  if (agentsBlocked) {
    logger.warnAsIs(
      `Agent apps can't sign in: ${agentsBlocked} To try them, set CORS_ORIGIN to BETTER_AUTH_URL's address alone.`,
    )
  }
  const oauthProvider = agentsBlocked
    ? undefined
    : agentOAuthProvider(db, baseURL, fetchClientMetadataResource)
  const emails = createAppEmails({
    webUrl,
    service: emailService,
    logLinks,
    log: (message) => logger.warn(message),
    // A link the flag asks to see is the point of its line: it is logged as is.
    logLink: (message) => logger.warnAsIs(message),
  })
  const alerts = notificationAlerts(process.env, { emails, webUrl, extensions })
  const auditing = auditAlerting(alerts)
  const authOptions: AuthOptions = {
    ...(oauthProvider && { oauthProvider }),
    accessPolicy: policy.access,
    signInChallenge: policy.signInChallenge,
    baseURL,
    // Kept in a file when .env sets none, so sessions outlive a restart.
    secret: await devAuthSecret(authSecret, resolve(__dirname, '../../.dev-auth-secret')),
    deleteOrganizationProblem: async (organizationId) => {
      const left = await db.countProjectsInOrganization(organizationId)
      return left > 0 ? ACCESS_REASONS.projectsLeft(left) : null
    },
    onSessionCreated: (session) => recordSignIn(db, policy, session, auditing),
    onOrganizationCreated: (data) => organizationCreated(db, data),
    onOrganizationUpdated: (data) => recordOrganizationUpdate(db, policy, data, auditing),
    createOrganizationProblem: async (userId) =>
      ownedOrganizationsProblem(await db.countOwnedOrganizations(userId)),
    deleteUserProblem: async (userId) => deleteBlockedReason(await db.soleOwnedOrgNames(userId)),
    giveUpOwnership: async (userId) => deleteBlockedReason(await db.stepDownAsOwner(userId)),
    onAccountEvent: (event) => recordAccountEvent(db, policy, event, auditing),
    secondStepCheck: (session, windowMs) => secondStepCheck(db, session, undefined, windowMs),
    webUrl,
    onImageOwnerDeleted: (owner) => discardOwnerImages(db, imageStore, owner),
    rateLimit: !isDev,
    database: sqlite,
    trustedOrigins: [...new Set([baseURL, ...corsOrigins])],
    // The web app's addresses (a LAN address, a tunnel's name) reach the API
    // through the dev server's proxy: sign-in links and callbacks use the one
    // the request came through.
    hosts,
    sendMagicLink,
    github: process.env['GITHUB_CLIENT_ID']
      ? {
          clientId: process.env['GITHUB_CLIENT_ID'],
          clientSecret: process.env['GITHUB_CLIENT_SECRET']!,
        }
      : undefined,
    google: process.env['GOOGLE_CLIENT_ID']
      ? {
          clientId: process.env['GOOGLE_CLIENT_ID'],
          clientSecret: process.env['GOOGLE_CLIENT_SECRET']!,
        }
      : undefined,
  }
  const auth = createAuth(authOptions)

  logger.info(`Image store: ${imageStore.kind}`)

  const { disabled, oauthReturnPath, makeFirstPlace, assistant, agentApps } = linked
  if (!selfHosted) {
    logger.info(
      `Extensions from ${EXTENSIONS_PACKAGE}/api: ${extensions.map((e) => e.id).join(', ')}`,
    )
  }
  if (disabled.length > 0) {
    logger.info(`Switched off by ${EXTENSIONS_PACKAGE}/api: ${disabled.join(', ')}`)
  }

  // Load node registry (built by `pnpm nodes:build`)
  const registryPath = resolve(__dirname, '../../../../nodes/registry.json')
  let nodeRegistry
  try {
    nodeRegistry = await loadNodeRegistry(registryPath)
    logger.info(`Node registry loaded: ${nodeRegistry.registry.size} nodes`)
  } catch {
    logger.warn('Node registry not found — run `pnpm nodes:build` to generate it')
  }

  const registryUrl = process.env['REGISTRY_URL'] ?? DEFAULT_REGISTRY_URL
  const remoteNodeRegistry = createRemoteNodeRegistry({
    baseUrl: registryUrl,
    override: () => policy.registryUrl(),
  })
  logger.info(`Remote node registry: ${registryUrl}`)

  const testSessionLimits = testSessionLimitsFromEnv(process.env)
  const testSessionRunner = new NodeTestSessionRunner()

  const localDevHost = createInProcessLocalDevHost()
  const app = createApp({
    ...(oauthProvider && { mcp: agentMcpDeps(auth, oauthProvider.resource) }),
    // Its own address is local, so a deploy warns that runs can't report
    // unless a tunnel's is set.
    runReports: runReportsAt(
      { override: process.env['RUN_REPORT_URL'], publicUrl: `http://localhost:${port}` },
      tokenEncryptionKey,
    ),
    accountProviders: accountProvidersOf(authOptions),
    db,
    auth,
    logger,
    corsOrigin: corsOrigins,
    isDev,
    enableLocalDev: true,
    localDevHost,
    // No real client in a dev .env: the API's own stub answers, so the flow
    // can be clicked through without a Cloudflare account.
    cloudflareOAuth,
    webUrl,
    nodeRegistry,
    remoteNodeRegistry,
    appName,
    deployer: new NodeWranglerDeployer(),
    testSessionRunner,
    testSessionLimits,
    nodeLimit: nodeLimitFromEnv(process.env),
    emails,
    alerts,
    publicFetch,
    imageStore,
    extensions,
    disabledFeatures: disabled,
    ...(oauthReturnPath && { oauthReturnPath }),
    ...(makeFirstPlace && { makeFirstPlace }),
    ...(assistant && { assistant }),
    ...(agentApps && { agentApps }),

    connectionAddress: (c) => getConnInfo(c).remote.address,
    // The Vite dev server is not a trusted hop: in dev, SSR calls are keyed
    // on loopback like any other local caller.
    clientIpPolicy: clientIpPolicyFromEnv(process.env),
  })

  logger.info(`API server running on http://localhost:${port}`)

  serve({ fetch: app.fetch, port })

  const stopMaintenance = startMaintenanceLoop(db, imageStore, {
    ...maintenanceOptionsFromEnv(process.env),
    alerts,
  })
  const stopAlerts = startAlertLoop(db, alerts)
  // The dev entry reaps too: without it a session started here outlives its
  // window, keeps its port, and holds the developer's own concurrency slot.
  const stopTestSessionReaper = startTestSessionReaper(
    { db, runner: testSessionRunner, limits: resolveTestSessionLimits(testSessionLimits) },
    30_000,
  )
  const abandoned = await abandonStaleNodeSessions(
    db,
    new Date(performance.timeOrigin).toISOString(),
    clearLeftNodeTestSessions,
  )
  if (abandoned > 0) {
    logger.info(`Wrote off ${abandoned} test session(s) left by a previous run`)
  }

  // Test sessions and local dev go with this process: their package kills
  // them when it exits. Waiting here for them to end by themselves would give
  // `tsx watch` time to kill this process first, and leave them running.
  const shutdown = () => {
    stopMaintenance()
    stopAlerts()
    stopTestSessionReaper()
    process.exit(0)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  // The terminal closing: left to Node, it ends the process without its exit hooks.
  process.on('SIGHUP', shutdown)
}

// A rejection nothing caught, or an exception nothing handled, still ends the
// process as Node's default does — but logged through the redacting logger:
// Node's own print would show its text (a database URL, an account id) raw.
process.on('unhandledRejection', (reason: unknown) => {
  createLogger('app').error('Unhandled rejection', reason)
  process.exit(1)
})
process.on('uncaughtException', (err: Error) => {
  createLogger('app').error('Uncaught exception', err)
  process.exit(1)
})

start().catch((err: unknown) => {
  createLogger('app').error(`Startup failed: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
