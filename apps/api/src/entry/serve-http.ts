import { recordAccountEvent, recordOrganizationUpdate, recordSignIn } from '../lib/audit.js'
import { secondStepCheck } from '../lib/confirm-state.js'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { resolve } from 'node:path'
import { networkInterfaces } from 'node:os'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import type { TestSessionRunner } from '@awaitstep/codegen'
import { organizationCreated } from '../lib/extension-hooks.js'
import { createApp, createAuth } from '../index.js'
import { accountProvidersOf, type AuthOptions, type AuthRateLimitStorage } from '../auth/config.js'
import { createLogger } from '../lib/logger.js'
import { discardOwnerImages } from '../lib/images.js'
import {
  CLIENT_HEADER_WITHOUT_PROOF_WARNING,
  clientIpPolicyFromEnv,
  compileClientIpPolicy,
  NO_PROXY_TRUST_WARNING,
} from '../lib/client-ip.js'
import { createWebServer } from './web-server.js'
import { loadNodeRegistry } from '../lib/node-registry-fs.js'
import { createRemoteNodeRegistry } from '../lib/remote-node-registry.js'
import { ACCESS_REASONS, deleteBlockedReason, ownedOrganizationsProblem } from '@awaitstep/ir'
import { DEFAULT_REGISTRY_URL, withDashboardPolicy } from '@awaitstep/storage'
import { createAppEmails, createEmailService, type EmailService } from '../lib/email.js'
import { createMagicLinkSender, logEmailLinksFromEnv } from '../lib/magic-link-sender.js'
import { runReportsAt } from '../lib/run-report-address.js'
import { NodeWranglerDeployer } from '@awaitstep/provider-cloudflare'
import { testSessionLimitsFromEnv } from '../lib/test-session-env.js'
import { nodeLimitFromEnv } from '../lib/node-limit.js'
import { publicFetch } from './public-fetch.js'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { agentMcpDeps, agentOAuthProvider, agentSignInBlocked } from '../mcp/agent-sign-in.js'
import type { LocalDevHost } from '../lib/local-dev-host.js'
import type { SharedLimits } from '../lib/shared-limit.js'
import type { ServeSetup } from './serve-setup.js'

function emailFromEnv(baseURL: string) {
  // Where the web app is: invite links point there. The web server serves the
  // API too, so it is one origin unless set apart.
  const webUrl = process.env['WEB_URL'] || baseURL
  const resendApiKey = process.env['RESEND_API_KEY']
  const emailService: EmailService | null = resendApiKey
    ? createEmailService({
        apiKey: resendApiKey,
        fromAddress: process.env['RESEND_FROM_EMAIL'],
        appName: process.env['APP_NAME'],
        appUrl: webUrl,
      })
    : null
  return {
    webUrl,
    logLinks: logEmailLinksFromEnv(process.env['LOG_EMAIL_LINKS'], false),
    emailService,
  }
}

export interface HttpServerDeps {
  appRoot: string
  setup: ServeSetup
  testSessionRunner: TestSessionRunner
  localDevHost: LocalDevHost
  sharedLimits: SharedLimits
  /** Where better-auth's limiter counts: one place for every request worker. */
  authRateLimitStorage: AuthRateLimitStorage
  /** The proof this server's own page calls carry to the API, the same in every request worker. */
  webHopSecret: string
}

/**
 * The API and the web server, both ports. Every request worker runs one;
 * test sessions, local dev and the shared limits live elsewhere and come in
 * through `deps`.
 */
export async function startHttpServer(deps: HttpServerDeps): Promise<void> {
  const { appRoot, setup } = deps
  const { db, baseURL, policy, extensions, cloudflareOAuth, imageStore } = setup
  const logger = createLogger('app')

  const appName = process.env['APP_NAME']
  const { webUrl, logLinks, emailService } = emailFromEnv(baseURL)
  const magicLinks = createMagicLinkSender({
    service: emailService,
    logLinks,
    logLink: (message) => logger.warnAsIs(message),
  })
  const emails = createAppEmails({
    webUrl,
    service: emailService,
    logLinks,
    log: (message) => logger.warn(message),
    // A link the flag asks to see is the point of its line: it is logged as is.
    logLink: (message) => logger.warnAsIs(message),
  })

  // Agent apps sign in through OAuth and reach the MCP endpoint, where the
  // address allows it.
  const agentsBlocked = agentSignInBlocked(baseURL)
  const oauthProvider = agentsBlocked
    ? undefined
    : agentOAuthProvider(db, baseURL, fetchClientMetadataResource)
  const authOptions: AuthOptions = {
    ...(oauthProvider && { oauthProvider }),
    accessPolicy: policy.access,
    signInChallenge: policy.signInChallenge,
    baseURL,
    secret: setup.authSecret,
    deleteOrganizationProblem: async (organizationId) => {
      const left = await db.countProjectsInOrganization(organizationId)
      return left > 0 ? ACCESS_REASONS.projectsLeft(left) : null
    },
    onSessionCreated: (session) => recordSignIn(db, policy, session),
    onOrganizationCreated: (data) => organizationCreated(db, data),
    onOrganizationUpdated: (data) => recordOrganizationUpdate(db, policy, data),
    createOrganizationProblem: async (userId) =>
      ownedOrganizationsProblem(await db.countOwnedOrganizations(userId)),
    deleteUserProblem: async (userId) => deleteBlockedReason(await db.soleOwnedOrgNames(userId)),
    giveUpOwnership: async (userId) => deleteBlockedReason(await db.stepDownAsOwner(userId)),
    onAccountEvent: (event) => recordAccountEvent(db, policy, event),
    secondStepCheck: (session, windowMs) => secondStepCheck(db, session, undefined, windowMs),
    webUrl,
    onImageOwnerDeleted: (owner) => discardOwnerImages(db, imageStore, owner),
    // Through drizzle, not the raw handle. Better-auth's own dialects map a
    // field to a column of the same name, and the postgres schema names
    // columns `email_verified`, `expires_at`, `user_id` — so every insert it
    // owns failed and nobody could sign in. SQLite only escaped that because
    // its schema happens to name columns `emailVerified`. The drizzle
    // adapter reads the mapping off the schema, so both dialects work and
    // this matches what the Workers entry already does.
    database: drizzleAdapter(setup.drizzleDb, { provider: setup.provider, schema: setup.dbSchema }),
    trustedOrigins: [baseURL],
    sendMagicLink: magicLinks.send,
    rateLimitStorage: deps.authRateLimitStorage,
    // Counted once for every request worker.
    ...(deps.sharedLimits.signInAddress && {
      signInAddressLimit: deps.sharedLimits.signInAddress,
    }),
    ...(deps.sharedLimits.signInInbox && { signInInboxLimit: deps.sharedLimits.signInInbox }),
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

  let nodeRegistry
  try {
    nodeRegistry = await loadNodeRegistry(resolve(appRoot, 'nodes/registry.json'))
  } catch {
    // The main process says so once at startup.
  }

  const registryUrl = process.env['REGISTRY_URL'] ?? DEFAULT_REGISTRY_URL
  const remoteNodeRegistry = createRemoteNodeRegistry({
    baseUrl: registryUrl,
    override: () => policy.registryUrl(),
  })

  // Who may name the client. The web server's own SSR calls prove
  // themselves with a secret main made and gave only to the request workers,
  // over their IPC channels: a page rendered here may call the API on another
  // worker, as the cluster hands out connections. A reverse proxy in front
  // proves itself with TRUSTED_PROXY_SECRET. Addresses are never enough on
  // their own — workflow code runs on this host too.
  const { webHopSecret } = deps
  const externalProxy = {
    ...clientIpPolicyFromEnv(process.env),
    // Workflow code in test sessions runs on this machine and can reach both
    // ports on any of its addresses; TRUSTED_PROXY_HOPS must not believe it.
    hostAddresses: Object.values(networkInterfaces()).flatMap((list) =>
      (list ?? []).map((entry) => entry.address),
    ),
  }
  const webHopPolicy = compileClientIpPolicy(externalProxy)

  const apiApp = createApp({
    ...(oauthProvider && { mcp: agentMcpDeps(auth, oauthProvider.resource) }),
    accountProviders: accountProvidersOf(authOptions),
    extensions,
    db,
    auth,
    logger,
    corsOrigin: baseURL,
    isDev: false,
    enableLocalDev: process.env['ENABLE_LOCAL_DEV'] === 'true',
    localDevHost: deps.localDevHost,
    cloudflareOAuth,
    webUrl,
    nodeRegistry,
    remoteNodeRegistry,
    appName,
    deployer: new NodeWranglerDeployer(),
    testSessionRunner: deps.testSessionRunner,
    testSessionLimits: testSessionLimitsFromEnv(process.env),
    nodeLimit: nodeLimitFromEnv(process.env),
    emails,
    runReports: runReportsAt(
      { override: process.env['RUN_REPORT_URL'], publicUrl: baseURL },
      setup.tokenEncryptionKey,
    ),
    sharedLimits: deps.sharedLimits,
    publicFetch,
    imageStore,

    connectionAddress: (c) => getConnInfo(c).remote.address,
    clientIpPolicy: {
      ...externalProxy,
      proxySecrets: [webHopSecret, ...externalProxy.proxySecrets],
    },
  })

  // ── Web server (/api, static, SSR) ──────────────────
  // It serves /api too, in this process, so one port is the whole app; the
  // API's own port stays for proxies that route /api there.
  const ssrPath = resolve(appRoot, 'apps/web/dist/server/server.js')
  const ssrModule = await import(ssrPath)
  const ssrServer = ssrModule.default

  const webApp = createWebServer({
    apiFetch: (request, env) => apiApp.fetch(request, env),
    // Pages carry the dashboard's Content-Security-Policy, its script nonce
    // handed to the router as request context — never read from the request,
    // so a client cannot choose it. Static assets go out without one.
    // Icons come from the registry chosen while running, when one was.
    ssrFetch: async (request) =>
      withDashboardPolicy((nonce) => ssrServer.fetch(request, { context: { nonce } }), {
        registryUrl: (await policy.registryUrl().catch(() => null)) ?? registryUrl,
      }),
    staticRoot: resolve(appRoot, 'apps/web/dist/client'),
    hop: { secret: webHopSecret, policy: webHopPolicy },
    logger,
  })

  await Promise.all([listen(apiApp.fetch, setup.apiPort), listen(webApp.fetch, setup.webPort)])
}

function listen(fetch: Parameters<typeof serve>[0]['fetch'], port: number): Promise<void> {
  return new Promise((resolveListening, reject) => {
    const server = serve({ fetch, port }, () => resolveListening())
    server.once('error', reject)
  })
}

/**
 * The startup notices every worker would otherwise repeat: said once, by the
 * process that starts them.
 */
export async function logServeNotices(appRoot: string, setup: ServeSetup): Promise<void> {
  const logger = createLogger('app')
  logger.info(`Database: ${process.env['DATABASE_URL'] ? 'postgres' : 'sqlite'}`)
  logger.info(`Image store: ${setup.imageStore.kind}`)
  const { emailService, logLinks } = emailFromEnv(setup.baseURL)
  const magicLinks = createMagicLinkSender({ service: emailService, logLinks, logLink: () => {} })
  logger[magicLinks.notice.level](magicLinks.notice.message)
  const agentsBlocked = agentSignInBlocked(setup.baseURL)
  if (agentsBlocked) logger.warn(`Agent apps can't sign in: ${agentsBlocked}`)
  try {
    const nodeRegistry = await loadNodeRegistry(resolve(appRoot, 'nodes/registry.json'))
    logger.info(`Node registry loaded: ${nodeRegistry.registry.size} nodes`)
  } catch {
    logger.warn('Node registry not found — run `pnpm nodes:build` to generate it')
  }
  logger.info(`Remote node registry: ${process.env['REGISTRY_URL'] ?? DEFAULT_REGISTRY_URL}`)
  const proxy = clientIpPolicyFromEnv(process.env)
  if (proxy.trustedClientHeader && proxy.proxySecrets.length === 0) {
    // The setting without the proof does nothing: the header is only believed
    // from a proven hop. Say so rather than leaving a dead setting in .env.
    logger.warn(CLIENT_HEADER_WITHOUT_PROOF_WARNING)
  } else if (
    proxy.proxySecrets.length === 0 &&
    proxy.trustedProxies.length === 0 &&
    proxy.trustedHops === undefined
  ) {
    // An upgrade from a release that trusted X-Forwarded-For lands here with
    // a proxy still in front: warn, not inform — it is the one setting that
    // silently merges every user into one rate limit.
    logger.warn(NO_PROXY_TRUST_WARNING)
  }
}
