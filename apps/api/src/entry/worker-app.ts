import { recordAccountEvent, recordOrganizationUpdate, recordSignIn } from '../lib/audit.js'
import { auditAlerting } from '../lib/audit-alerts.js'
import { secondStepCheck } from '../lib/confirm-state.js'
import { appPolicyOf } from '../lib/access-policy.js'
import { maintenanceOptionsFromEnv, runMaintenance } from '../lib/maintenance.js'
import type { SharedLimit } from '../lib/shared-limit.js'
import type { DrizzleDatabaseAdapter, TokenCrypto } from '@awaitstep/db'
import {
  workerDatabase,
  type WorkerDatabase,
  type WorkerDatabaseBindings,
} from './worker-database.js'
import { organizationCreated, useExtensionHooks } from '../lib/extension-hooks.js'
import { createApp, createAuth, type AppDeps } from '../index.js'
import type { AppExtension, ExtensionsPackage } from '../types.js'
import { checkExtensions, extensionAlertStores } from '../lib/extensions.js'
import { useExtensionProviders } from '../lib/provider-registry.js'
import { checkOAuthReturnPath } from '../lib/oauth-return-path.js'
import { accountProvidersOf, type AuthOptions } from '../auth/config.js'
import { createTokenCrypto } from '../lib/token-crypto.js'
import { createLogger } from '../lib/logger.js'
import { parseAppOrigins } from '../lib/app-origins.js'
import { imageStoreFromEnv } from '../lib/image-store-env.js'
import { discardOwnerImages } from '../lib/images.js'
import { buildNodeRegistry, type RegistryFile } from '../lib/node-registry.js'
import { createRemoteNodeRegistry } from '../lib/remote-node-registry.js'
import {
  ACCESS_REASONS,
  checkDisabledFeatures,
  deleteBlockedReason,
  ownedOrganizationsProblem,
  type OssFeature,
} from '@awaitstep/ir'
import { createAppEmails, createEmailService, type EmailService } from '../lib/email.js'
import { createResendTransport } from '../lib/email-transport.js'
import { createMagicLinkSender, logEmailLinksFromEnv } from '../lib/magic-link-sender.js'
import { authSecretFrom } from '../lib/auth-secret.js'
import { checkPublicRunUrl } from '../lib/public-run-url.js'
import { runReportsAt } from '../lib/run-report-address.js'
import {
  takeOwnDeliveries,
  type OwnDeliveryTaken,
  type OwnRunDelivery,
} from '../lib/run-reports.js'
import type { FailureAlerting } from '../lib/run-failure.js'
import {
  settleRuns,
  tellFunctionsFailed,
  type FailedCall,
  type RecordedRun,
} from '../lib/run-settle.js'
import type { TestSessionRunner } from '@awaitstep/codegen'
import {
  SandboxWranglerDeployer,
  SandboxTestSessionRunner,
  durationMs,
  type SandboxHandle,
} from '@awaitstep/provider-cloudflare'
import { testSessionLimitsFromEnv } from '../lib/test-session-env.js'
import { nodeLimitFromEnv } from '../lib/node-limit.js'
import {
  createAlerts,
  createChannelSenders,
  type Alerts,
  type AlertsOptions,
} from '../lib/alerts/index.js'
import { reapTestSessions } from '../lib/test-sessions.js'
import {
  containerInactivityMs,
  resolveTestSessionLimits,
  sharingContainers,
  type TestSessionLimits,
} from '../lib/test-session-policy.js'
import { cloudflareOAuthFromEnv } from '../lib/cloudflare-oauth-config.js'
import { createConnectionRefresh } from '../lib/connection-refresh.js'
import registryData from '../../../../nodes/registry.json' with { type: 'json' }
import {
  agentMcpDeps,
  agentOAuthProvider,
  agentSignInBlocked,
  fetchClientMetadataByName,
} from '../mcp/agent-sign-in.js'

const DEFAULT_REGISTRY_URL = 'https://raw.githubusercontent.com/awaitstep/awaitstep/main/registry'

/** A Workers Rate Limiting binding: one count for every isolate. */
interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/**
 * A binding as a shared limit; none when the install has not bound it. A binding that fails lets the
 * request through: each isolate's own count still holds.
 */
function sharedLimitOf(binding: RateLimitBinding | undefined): SharedLimit | undefined {
  if (!binding) return undefined
  return {
    take: (key) =>
      binding.limit({ key }).then(
        (answer) => answer.success,
        () => true,
      ),
  }
}

export interface Env extends WorkerDatabaseBindings {
  /** The sandbox's Durable Object: the class `@awaitstep/provider-cloudflare/sandbox-object` exports. */
  SANDBOX: DurableObjectNamespace
  /** Requests for a sign-in link, or to register an agent app, a minute, from one address. */
  SIGN_IN_LIMIT?: RateLimitBinding
  /** Sign-in links, a minute, to one email address. */
  SIGN_IN_ADDRESS_LIMIT?: RateLimitBinding
  /** Run deliveries, a minute, from one deploy. */
  RUN_REPORT_LIMIT?: RateLimitBinding
  TOKEN_ENCRYPTION_KEY: string
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL?: string
  /** Where deployed workflows report their runs, when that isn't `BETTER_AUTH_URL`. */
  RUN_REPORT_URL?: string
  /** The app's origin, or a comma-separated list of them; the first is the dashboard's. */
  CORS_ORIGIN?: string
  /** The web app's origin, for invite links; defaults to CORS_ORIGIN's first, then the API's URL. */
  WEB_URL?: string
  /** `1` logs invite links instead of sending them when RESEND_API_KEY is unset — QA only. */
  LOG_EMAIL_LINKS?: string
  /**
   * `1` builds sign-in links and callbacks on whichever CORS_ORIGIN address a
   * request came through (a dev server's LAN address, a tunnel), read from the
   * proxy's forwarding headers. Local development only: a client can set them.
   */
  DEV_FOLLOW_HOST?: string
  /**
   * Where workflows run from outside, as the dashboard shows it: replaces the
   * extensions package's `publicRunUrl` (a staging address, say).
   */
  PUBLIC_RUN_URL?: string
  RESEND_API_KEY?: string
  RESEND_FROM_EMAIL?: string
  APP_NAME?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** Self-managed Cloudflare OAuth client; unset, Connections offers API tokens only. */
  CLOUDFLARE_OAUTH_CLIENT_ID?: string
  CLOUDFLARE_OAUTH_CLIENT_SECRET?: string
  /** The registered callback; defaults to `<BETTER_AUTH_URL>/api/oauth/cloudflare/callback`. */
  CLOUDFLARE_OAUTH_REDIRECT_URI?: string
  /** Space- or comma-separated OAuth scope IDs; defaults to the deploy minimum. */
  CLOUDFLARE_OAUTH_SCOPES?: string
  REGISTRY_URL?: string
  SANDBOX_DEPLOY_TIMEOUT?: string
  /**
   * How many sandbox containers the platform runs at once, deploys and test
   * sessions together: the containers configuration's own number, repeated
   * here because a Worker cannot read that configuration.
   */
  SANDBOX_MAX_INSTANCES?: string
  /** How long a deploy's container may go unused before the platform stops it: `90s`, `5m`, `1h`. */
  SANDBOX_SLEEP_AFTER?: string
  /**
   * `s3` keeps uploaded photos and logos in R2 through its S3 API (the
   * cloud's setting); unset, D1 keeps them in the image rows.
   */
  IMAGE_STORE?: string
  /** `https://<account-id>.r2.cloudflarestorage.com` for R2. */
  S3_ENDPOINT?: string
  S3_BUCKET?: string
  S3_ACCESS_KEY_ID?: string
  S3_SECRET_ACCESS_KEY?: string
  /** `auto` for R2 (the default). */
  S3_REGION?: string
}

/** The image store this deployment's settings ask for. */
function workerImageStore(env: Env, db: DrizzleDatabaseAdapter) {
  return imageStoreFromEnv(env as unknown as Record<string, string | undefined>, db)
}

/** The first tick of an hour (the cron fires every minute). */
function isTopOfHour(scheduledTime: number): boolean {
  return new Date(scheduledTime).getUTCMinutes() === 0
}

/** The web origin links are built on when no request supplies one (the cron). */
function cronWebOrigin(env: Env): string | undefined {
  return env.WEB_URL ?? parseAppOrigins(env.CORS_ORIGIN)[0] ?? env.BETTER_AUTH_URL
}

/** Where the dashboard is opened: links in mail point there, and passkeys are bound to it. */
function dashboardUrl(env: Env, baseURL: string): string {
  return env.WEB_URL || parseAppOrigins(env.CORS_ORIGIN)[0] || baseURL
}

/**
 * The app's mail for this deployment: Resend when a key is set, else logged with `LOG_EMAIL_LINKS=1`.
 * `from` in place of `RESEND_FROM_EMAIL`.
 */
function workerEmails(
  env: Env,
  baseURL: string,
  logger: ReturnType<typeof createLogger>,
  from = env.RESEND_FROM_EMAIL,
) {
  const webUrl = dashboardUrl(env, baseURL)
  const emailService: EmailService | null = env.RESEND_API_KEY
    ? createEmailService({
        transport: createResendTransport({
          apiKey: env.RESEND_API_KEY,
          fromAddress: from,
        }),
        appName: env.APP_NAME,
        appUrl: webUrl,
      })
    : null
  const logLinks = logEmailLinksFromEnv(env.LOG_EMAIL_LINKS, false)
  const { send: sendMagicLink } = createMagicLinkSender({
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
  return { emails, sendMagicLink }
}

/**
 * Everything `createApp` needs on Workers, built from the Worker's bindings,
 * and the database scope its requests run in: an entry that builds its own
 * app must run every request (and cron run) inside `database.run`, or a
 * Postgres-backed app refuses its queries. A wrapping entry adds its own
 * deps (extensions) on top.
 */
/**
 * The runtime's `waitUntil`, so work after a response (a sign-in link's mail)
 * isn't cut off with it. Imported here, not at the top: only workerd has the
 * module, and this file's tests run on Node.
 */
async function workerWaitUntil(): Promise<AuthOptions['runInBackground']> {
  try {
    const { waitUntil } = await import('cloudflare:workers')
    return waitUntil
  } catch {
    return undefined
  }
}

/**
 * Extensions that need the request's database (their own tables), built once
 * per app with it. The public Worker passes the self-hosted one; a hosted
 * service passes none.
 */
export type DatabaseExtensions = (context: {
  env: Env
  database: WorkerDatabase
  hasCloudflareOAuth: boolean
  /** What the database's secrets are encrypted with. */
  tokenCrypto: TokenCrypto
}) => readonly AppExtension[]

export async function buildWorkerDeps(
  env: Env,
  baseURL: string,
  plugged: {
    extensions?: readonly AppExtension[]
    withDatabase?: DatabaseExtensions
    /** How alerts reach channels, in place of the default. */
    alerts?: Alerts
  } = {},
): Promise<{ deps: AppDeps; database: WorkerDatabase }> {
  const logger = createLogger('app')

  if (!env.TOKEN_ENCRYPTION_KEY) {
    throw new Error('TOKEN_ENCRYPTION_KEY secret is required')
  }
  if (!authSecretFrom(env.BETTER_AUTH_SECRET)) {
    throw new Error('BETTER_AUTH_SECRET secret is required')
  }

  const tokenCrypto = await createTokenCrypto(env.TOKEN_ENCRYPTION_KEY)
  const cloudflareOAuth = cloudflareOAuthFromEnv(
    env as unknown as Record<string, string | undefined>,
    {
      baseURL,
      isDev: false,
      originConfigured: Boolean(env.BETTER_AUTH_URL || env.WEB_URL || env.CORS_ORIGIN),
    },
  )
  const database = workerDatabase(env, {
    tokenCrypto,
    refreshConnection: createConnectionRefresh(cloudflareOAuth),
  })
  const db = database.db
  const imageStore = workerImageStore(env, db)

  const { emails, sendMagicLink } = workerEmails(env, baseURL, logger)

  const extensions = [
    ...(plugged.extensions ?? []),
    ...(plugged.withDatabase?.({
      env,
      database,
      hasCloudflareOAuth: Boolean(cloudflareOAuth),
      tokenCrypto,
    }) ?? []),
  ]
  const policy = appPolicyOf(extensions)
  const runInBackground = await workerWaitUntil()
  const hosts =
    env.DEV_FOLLOW_HOST === '1'
      ? parseAppOrigins(env.CORS_ORIGIN).map((origin) => new URL(origin).host)
      : undefined
  // Agent apps sign in through OAuth and reach the MCP endpoint, where the
  // address allows it.
  const agentsBlocked = agentSignInBlocked(baseURL, hosts)
  if (agentsBlocked) logger.warn(`Agent apps can't sign in: ${agentsBlocked}`)
  const oauthProvider = agentsBlocked
    ? undefined
    : agentOAuthProvider(db, baseURL, fetchClientMetadataByName)
  const webUrl = dashboardUrl(env, baseURL)
  const alerts =
    plugged.alerts ??
    createAlerts({
      senders: createChannelSenders({ emails }),
      webUrl,
      stores: extensionAlertStores(extensions),
    })
  const auditing = auditAlerting(alerts, runInBackground)
  const authOptions: AuthOptions = {
    ...(oauthProvider && { oauthProvider }),
    accessPolicy: policy.access,
    signInChallenge: policy.signInChallenge,
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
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
    database: database.authDatabase,
    trustedOrigins: [...new Set([baseURL, ...parseAppOrigins(env.CORS_ORIGIN)])],
    ...(hosts && { hosts }),
    sendMagicLink,
    signInAddressLimit: sharedLimitOf(env.SIGN_IN_ADDRESS_LIMIT),
    runInBackground,
    github: env.GITHUB_CLIENT_ID
      ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET! }
      : undefined,
    google: env.GOOGLE_CLIENT_ID
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET! }
      : undefined,
  }
  const auth = createAuth(authOptions)

  const nodeRegistry = buildNodeRegistry(registryData as unknown as RegistryFile)
  const registryUrl = env.REGISTRY_URL ?? DEFAULT_REGISTRY_URL
  const remoteNodeRegistry = createRemoteNodeRegistry({
    baseUrl: registryUrl,
    override: () => policy.registryUrl(),
  })

  const maxDeployMs = env.SANDBOX_DEPLOY_TIMEOUT
    ? parseInt(env.SANDBOX_DEPLOY_TIMEOUT, 10) * 1000
    : undefined

  const deployer = new SandboxWranglerDeployer((id) => sandboxOf(env, id), {
    ...(maxDeployMs && { maxDeployMs }),
    inactivityTimeoutMs: durationMs(env.SANDBOX_SLEEP_AFTER, DEPLOY_INACTIVITY_MS),
  })

  const testSessionLimits = testSessionLimitsOf(env)

  const appOrigins = parseAppOrigins(env.CORS_ORIGIN)

  const deps: AppDeps = {
    ...(oauthProvider && { mcp: agentMcpDeps(auth, oauthProvider.resource) }),
    accountProviders: accountProvidersOf(authOptions),
    extensions,
    db,
    auth,
    logger,
    corsOrigin: appOrigins.length > 0 ? appOrigins : baseURL,
    isDev: false,
    enableLocalDev: false,
    runtime: 'workers',
    // A Worker has no stub: only a real client in the environment turns the
    // OAuth routes on.
    cloudflareOAuth,
    webUrl,
    // Cloudflare's edge writes cf-connecting-ip on every request; the web
    // Worker forwards it across the service binding.
    clientIpPolicy: { mode: 'edge', header: 'cf-connecting-ip' },
    nodeRegistry,
    remoteNodeRegistry,
    appName: env.APP_NAME,
    deployer,
    testSessionRunner: testSessionRunnerFor(env, resolveTestSessionLimits(testSessionLimits)),
    testSessionLimits,
    nodeLimit: nodeLimitFromEnv(env as unknown as Record<string, string | undefined>),
    emails,
    // Left to the app when not brought, so it sends with the emails these deps end up with.
    ...(plugged.alerts && { alerts }),
    // The public URL as configured, never the request's own: a token must not follow a Host header.
    runReports: runReportsAt(
      { override: env.RUN_REPORT_URL, publicUrl: env.BETTER_AUTH_URL },
      env.TOKEN_ENCRYPTION_KEY,
    ),
    runInBackground,
    imageStore,
    sharedLimits: {
      signIn: sharedLimitOf(env.SIGN_IN_LIMIT),
      runReports: sharedLimitOf(env.RUN_REPORT_LIMIT),
    },
  }
  return { deps, database }
}

/**
 * The test-session limits the settings ask for, held under the containers the
 * platform runs at once: the request path and the cron read them the same way.
 */
function testSessionLimitsOf(env: Env) {
  const set = env.SANDBOX_MAX_INSTANCES?.trim()
  return sharingContainers(
    testSessionLimitsFromEnv(env as unknown as Record<string, string | undefined>),
    // Set but not a count reads as not a number, which is held to the smallest pool.
    set ? (/^\d+$/.test(set) ? Number(set) : Number.NaN) : undefined,
  )
}

/** How long a deploy's container may go unused when `SANDBOX_SLEEP_AFTER` does not say. */
const DEPLOY_INACTIVITY_MS = 5 * 60_000

/**
 * A sandbox by name. The stub carries the methods of the class the binding
 * names, which the platform types as its own RPC shapes: they are the
 * sandbox's, so it is read as one.
 */
function sandboxOf(env: Env, id: string): SandboxHandle {
  return env.SANDBOX.getByName(id) as unknown as SandboxHandle
}

// A test session's container is given the session's own idle time and start
// limit, not the deploy's. The request path and the cron reaper both build the
// runner here so their container lifetimes cannot drift apart.
function testSessionRunnerFor(env: Env, limits: TestSessionLimits): SandboxTestSessionRunner {
  return new SandboxTestSessionRunner((id) => sandboxOf(env, id), {
    inactivityTimeoutMs: containerInactivityMs(limits),
    startTimeoutMs: limits.startTimeoutMs,
  })
}

/** The database for work no request started (the cron, a queue). */
async function backgroundDatabase(env: Env): Promise<WorkerDatabase> {
  return (await backgroundSetup(env)).database
}

async function backgroundSetup(env: Env) {
  const tokenCrypto = await createTokenCrypto(env.TOKEN_ENCRYPTION_KEY)
  const cloudflareOAuth = cloudflareOAuthFromEnv(
    env as unknown as Record<string, string | undefined>,
    {
      baseURL: cronWebOrigin(env) ?? 'http://localhost',
      isDev: false,
      originConfigured: Boolean(env.BETTER_AUTH_URL || env.WEB_URL || env.CORS_ORIGIN),
    },
  )
  const database = workerDatabase(env, {
    tokenCrypto,
    refreshConnection: createConnectionRefresh(cloudflareOAuth),
  })
  return { env, database, tokenCrypto, hasCloudflareOAuth: Boolean(cloudflareOAuth) }
}

/** Mail for that work: none without a configured web origin, when links would be relative. */
function backgroundEmails(env: Env, from?: string) {
  const origin = cronWebOrigin(env)
  return origin ? workerEmails(env, origin, createLogger('cron'), from).emails : undefined
}

/** Alerts for that work: an entry with its own passes them in place of these. */
function backgroundAlerts(env: Env, extensions: readonly AppExtension[] = []): Alerts {
  return workerAlerts(env, { stores: extensionAlertStores(extensions) })
}

/**
 * Alerts as a Worker sends them, with an entry's own choices: who their emails reach, and the
 * address those come from. Such an entry gives them to `createWorker` and to each function here
 * that takes `alerts`.
 */
export function workerAlerts(
  env: Env,
  options: Pick<AlertsOptions, 'membersOnly' | 'stores' | 'limits'> & {
    /** In place of `RESEND_FROM_EMAIL`, so alerts can't cost sign-in links their good name. */
    from?: string
  } = {},
): Alerts {
  const { from, ...rest } = options
  return createAlerts({
    ...rest,
    senders: createChannelSenders({ emails: backgroundEmails(env, from) }),
    webUrl: cronWebOrigin(env),
  })
}

/** How that work tells of a failure: the first try goes on after it, where the runtime allows. */
async function backgroundAlerting(alerts: Alerts): Promise<FailureAlerting> {
  const runInBackground = await workerWaitUntil()
  return {
    links: alerts.links,
    raise: (db, alert) => alerts.raise(db, alert, runInBackground),
  }
}

/**
 * Tells the watchers of recorded function calls that failed, outside a request, for an entry that hears
 * of them itself. A workflow's run is left as its tracker delivered it. Answers each run's status in
 * order; null where the run isn't its organization's or could not be read.
 */
export async function settleRecordedRuns(
  env: Env,
  runs: readonly RecordedRun[],
  alerts = backgroundAlerts(env),
): Promise<Array<string | null>> {
  const database = await backgroundDatabase(env)
  const emails = backgroundEmails(env)
  const alerting = await backgroundAlerting(alerts)
  // A read that fails answers null for every run: each is worth handing over again.
  return database.run(() =>
    settleRuns(database.db, runs, emails, alerting).catch(() => runs.map(() => null)),
  )
}

/**
 * Records run deliveries from a runtime that is this app's own (a provider that `tracksRuns`), which reach
 * its entry by a way no one outside can write to (a queue): nothing is signed, so the caller answers for
 * whose runs they are. Such a delivery moves a recorded run on and adds none. Answers each in order: taken,
 * why not, or null for one that could not be written and is worth handing over again.
 */
export async function takeRunDeliveries(
  env: Env,
  deliveries: readonly OwnRunDelivery[],
  alerts = backgroundAlerts(env),
): Promise<Array<OwnDeliveryTaken | null>> {
  if (deliveries.length === 0) return []
  const database = await backgroundDatabase(env)
  const emails = backgroundEmails(env)
  const alerting = await backgroundAlerting(alerts)
  return database.run(() => takeOwnDeliveries({ db: database.db, emails, alerting }, deliveries))
}

export type { OwnDeliveryTaken, OwnRunDelivery }

/**
 * Tells the watchers of functions whose calls failed, for an entry that
 * counts calls instead of recording them (no run to settle). Never throws:
 * a notice not sent costs the caller nothing.
 */
export async function tellCallsFailed(
  env: Env,
  calls: readonly FailedCall[],
  alerts?: Alerts,
): Promise<void> {
  if (calls.length === 0) return
  try {
    const database = await backgroundDatabase(env)
    const emails = backgroundEmails(env)
    const alerting = await backgroundAlerting(alerts ?? backgroundAlerts(env))
    await database.run(() => tellFunctionsFailed(database.db, calls, emails, alerting))
  } catch (error) {
    // The calls are counted; their notice is the only thing lost.
    createLogger('queue').error('Failed calls could not be told', { error: String(error) })
  }
}

export type { FailedCall }

/**
 * What a Worker entry plugs in: the extensions package's own export, so the
 * Worker and the dev server read one shape. The public Worker passes nothing.
 */
export type WorkerOptions = Partial<ExtensionsPackage>

/**
 * The options as `createApp` takes them, checked: a malformed set throws.
 * Installs the extensions' providers here, at module load, and not only in
 * `createApp`: the cron handler never builds the app, and resolves providers.
 */
export function workerAppOptions(options: WorkerOptions): {
  extensions: readonly AppExtension[]
  disabledFeatures: readonly OssFeature[]
  oauthReturnPath?: string
  acceptedAuth?: ExtensionsPackage['acceptedAuth']
  publicRunUrl?: string
  testSessionRunner?: TestSessionRunner
  makeFirstPlace?: ExtensionsPackage['makeFirstPlace']
  assistant?: ExtensionsPackage['assistant']
  agentApps?: ExtensionsPackage['agentApps']
} {
  const extensions = options.extensions ?? []
  checkExtensions(extensions)
  useExtensionProviders(extensions)
  useExtensionHooks(extensions)
  return {
    extensions,
    disabledFeatures: checkDisabledFeatures(options.disabled ?? []),
    ...(options.oauthReturnPath !== undefined && {
      oauthReturnPath: checkOAuthReturnPath(options.oauthReturnPath),
    }),
    ...(options.acceptedAuth !== undefined && { acceptedAuth: options.acceptedAuth }),
    ...(options.publicRunUrl !== undefined && {
      publicRunUrl: checkPublicRunUrl(options.publicRunUrl),
    }),
    ...(options.testSessionRunner !== undefined && {
      testSessionRunner: options.testSessionRunner,
    }),
    ...(options.makeFirstPlace !== undefined && { makeFirstPlace: options.makeFirstPlace }),
    ...(options.assistant !== undefined && { assistant: options.assistant }),
    ...(options.agentApps !== undefined && { agentApps: options.agentApps }),
  }
}

/** The run address the deployment sets for itself, over the extensions package's. */
export function publicRunUrlFrom(env: Pick<Env, 'PUBLIC_RUN_URL'>): { publicRunUrl?: string } {
  return env.PUBLIC_RUN_URL ? { publicRunUrl: checkPublicRunUrl(env.PUBLIC_RUN_URL) } : {}
}

/**
 * The Worker's handlers. The public Worker is `createWorker()`; an entry that
 * plugs features in exports `createWorker(extensionsPackage)` as its default
 * instead, and must also
 * `export { Sandbox } from '@awaitstep/provider-cloudflare/sandbox-object'`, as
 * `worker.ts` does — wrangler refuses the containers config without it.
 * A malformed set of extensions, an unknown switch or a return path that could
 * leave the web app throws here, at module load.
 */
export function createWorker(
  options: WorkerOptions = {},
  more: {
    withDatabase?: DatabaseExtensions
    /** How alerts reach channels, in requests and on the schedule, in place of the default. */
    alerts?: (env: Env) => Alerts
  } = {},
) {
  const { extensions, ...appOptions } = workerAppOptions(options)
  let cached: {
    env: Env
    baseURL: string
    app: ReturnType<typeof createApp>
    database: WorkerDatabase
  } | null = null

  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const baseURL = env.BETTER_AUTH_URL ?? new URL(request.url).origin
      if (!cached || cached.env !== env || cached.baseURL !== baseURL) {
        const { deps, database } = await buildWorkerDeps(env, baseURL, {
          extensions,
          withDatabase: more.withDatabase,
          ...(more.alerts && { alerts: more.alerts(env) }),
        })
        cached = {
          env,
          baseURL,
          app: createApp({
            ...deps,
            ...appOptions,
            ...publicRunUrlFrom(env),
          }),
          database,
        }
      }
      const { app, database } = cached
      // Everything the request starts, a streamed body included, runs on its own connections.
      return database.run(() => app.fetch(request, env, ctx))
    },

    // Cron-driven counterpart of serve.ts's interval loops.
    async scheduled(
      controller: ScheduledController,
      env: Env,
      ctx: ExecutionContext,
    ): Promise<void> {
      const setup = await backgroundSetup(env)
      const { database } = setup
      const db = database.db
      // Nothing in a Worker survives between requests, so the cron is where
      // expired sessions get stopped.
      const limits = resolveTestSessionLimits(testSessionLimitsOf(env))
      const alerts =
        more.alerts?.(env) ??
        backgroundAlerts(env, [...(extensions ?? []), ...(more.withDatabase?.(setup) ?? [])])
      // allSettled, not all: one task rejecting would otherwise end the others'
      // waitUntil partway through, leaving sessions unreaped.
      ctx.waitUntil(
        database.run(() =>
          Promise.allSettled([
            // The cron runs every minute; the purges and the expiry check need an hour.
            isTopOfHour(controller.scheduledTime)
              ? runMaintenance(db, new Date(), workerImageStore(env, db), {
                  ...maintenanceOptionsFromEnv(
                    env as unknown as Record<string, string | undefined>,
                  ),
                  alerts,
                })
              : Promise.resolve(),
            // Second tries, and what a request that was cut off had left.
            alerts.sendDue(db),
            reapTestSessions({
              db,
              // The entry's own runner when it brings one: it is what started them.
              runner: appOptions.testSessionRunner ?? testSessionRunnerFor(env, limits),
              limits,
            }),
          ]),
        ),
      )
    },
  } satisfies ExportedHandler<Env>
}
