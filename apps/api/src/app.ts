import { createAlerts, createChannelSenders, type Alerts } from './lib/alerts/index.js'
import { runReportRoutes } from './routes/run-reports.js'
import { RUN_REPORTS_PATH, type RunReports } from './lib/run-reports.js'
import type { SharedLimits } from './lib/shared-limit.js'
import { rateLimitKey } from './lib/client-ip.js'
import { tooManyRequests } from './middleware/rate-limit.js'
import { Hono, type Context } from 'hono'
import { MCP_CALLS_PER_MINUTE, mcpChallenge, mcpRoute, type McpOffer } from './mcp/server.js'
import { createRateLimiter } from './middleware/rate-limit.js'
import type { McpTool } from './mcp/tools/tool.js'
import { withoutDpop } from './mcp/agent-sign-in.js'
import { agentToolCalls } from './lib/agent-tool-call.js'
import { assistantCalls } from './lib/assistant-call.js'
import { createAssistantRuntime, type AssistantOptions } from './assistant/runtime.js'
import type { OAuthTokenVerifier } from './mcp/oauth-tokens.js'
import { AGENTS_SWITCHED_OFF, featureOff } from './lib/feature-switches.js'
import { HTTPException } from 'hono/http-exception'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { logger as honoLogger } from 'hono/logger'
import { requestId } from 'hono/request-id'
import type { AppEmails, AppEnv, AppExtension, RunInBackground } from './types.js'
import { checkExtensions, extensionAlertStores } from './lib/extensions.js'
import { strictCallTargets, useExtensionProviders } from './lib/provider-registry.js'
import { makeFirstPlace, type MakeFirstPlace } from './lib/first-place.js'
import { useExtensionHooks } from './lib/extension-hooks.js'
import type { Auth } from './auth/config.js'
import type { Logger } from './lib/logger.js'
import { withExtensionNodes, type AppNodeRegistry } from './lib/node-registry.js'
import type { RemoteNodeRegistry } from './lib/remote-node-registry.js'
import type { WranglerDeployer } from '@awaitstep/provider-cloudflare'
import type { TestSessionRunner } from '@awaitstep/codegen'
import {
  checkDisabledFeatures,
  type AccountProviders,
  type OssFeature,
  type ReleaseNote,
} from '@awaitstep/ir'
import { appPolicyOf } from './lib/access-policy.js'
import {
  checkReleaseNotes,
  newestReleaseNotes,
  RELEASE_NOTES,
  RELEASE_NOTES_LIMIT,
  RELEASE_NOTES_SINCE,
} from '@awaitstep/release-notes'
import type { ImageStore } from '@awaitstep/storage'
import type { CloudflareOAuthRuntime } from './lib/cloudflare-oauth-config.js'
import { createCloudflareOAuthStub } from './dev/cloudflare-oauth-stub.js'
import type { TestSessionLimits } from './lib/test-session-policy.js'
import { createLogger } from './lib/logger.js'
import { redactText } from './lib/log-redaction.js'
import { createRouter } from './routes/index.js'
import { DASHBOARD_HEADERS, corsPolicy } from './middleware/cors-policy.js'
import { originCheck } from './middleware/origin-check.js'
import { createAuthMiddleware, type AcceptedAuth } from './middleware/auth.js'
import { checkPublicRunUrl } from './lib/public-run-url.js'
import { imageResponseHeaders, images } from './routes/images.js'
import { databaseImageStore } from './lib/images.js'
import { resolveTestSessionLimits } from './lib/test-session-policy.js'
import { checkNodeLimit } from './lib/node-limit.js'
import { MAX_REQUEST_BYTES, hasNulInAddress } from './lib/request-limits.js'
import { checkOAuthReturnPath } from './lib/oauth-return-path.js'
import type { LocalDevHost } from './lib/local-dev-host.js'
import {
  compileClientIpPolicy,
  hasMismatchedProof,
  headersForAuth,
  IGNORED_FORWARDING_WARNING,
  inProcessCallAddress,
  ignoresForwarding,
  MISMATCHED_PROOF_WARNING,
  resolveClientIp,
  type ClientIpPolicy,
} from './lib/client-ip.js'

export interface AppDeps {
  /**
   * The MCP endpoint agent apps connect to, signed in through OAuth: the
   * endpoint's URL, how a token is read, and the challenge a refusal carries.
   * Absent (or on an entry that signs no one in), neither `/api/mcp` nor its
   * discovery documents exist. The `agents` feature switch turns it off while
   * running.
   */
  mcp?: {
    resource: string
    tokens: OAuthTokenVerifier
    challenge: (url: string) => Promise<string>
    /** The tools agent apps get; `MCP_TOOLS` when absent. */
    tools?: readonly McpTool[]
    /** What an agent is told on connecting; `SERVER_INSTRUCTIONS` when absent. */
    instructions?: string
  }
  /** What agent apps are offered, over `mcp`'s own: tools, words, and lines on where this edition differs. */
  agentApps?: McpOffer
  /** Replaces parts of the Assistant: its providers, model client, tools, words, limits or stores. */
  assistant?: AssistantOptions
  db: AppEnv['Variables']['db']
  auth: Auth
  logger?: Logger
  corsOrigin?: string | string[]
  isDev?: boolean
  enableLocalDev?: boolean
  /**
   * Where the local-dev session runs, with `enableLocalDev`. Absent, in this
   * process; an entry serving from several processes passes one that reaches
   * the process holding it.
   */
  localDevHost?: LocalDevHost
  runtime?: 'node' | 'workers'
  nodeRegistry?: AppNodeRegistry
  remoteNodeRegistry?: RemoteNodeRegistry
  appName?: string
  deployer?: WranglerDeployer
  /**
   * Runs workflows before they are deployed. Absent — the kill switch, or a
   * deployment with no container available — and the test-session routes
   * answer 501 rather than disappearing, so a client is told why.
   */
  testSessionRunner?: TestSessionRunner
  testSessionLimits?: Partial<Record<keyof TestSessionLimits, number | undefined>>
  /**
   * The most nodes a workflow or function may hold where no extension sets
   * an organization's own (`WORKFLOW_NODE_LIMIT`). Absent, the default; one
   * outside the bounds is refused at startup.
   */
  nodeLimit?: number
  /**
   * The TCP peer's address, read from the runtime the entry point owns.
   * Under the `proxied` policy it is the client unless it is a trusted proxy.
   */
  connectionAddress?: (c: Context<AppEnv>) => string | undefined
  /**
   * Whose word on the client address counts — see lib/client-ip.ts. Defaults
   * to trusting no one (every client keyed on its connection); the Node
   * entries add the proxy secrets, the Workers entry passes `edge`.
   */
  clientIpPolicy?: ClientIpPolicy
  /**
   * How invitations and their follow-ups are sent. Absent, nothing is sent
   * and the links are not even logged; the entry points pass a logger-backed
   * one when there is no mail service, as they do for magic links.
   */
  emails?: AppEmails
  /**
   * The fetch the server calls a deployment's own URL with (a route or
   * custom domain a user typed). The Node entries pass one that refuses
   * private addresses; absent, the runtime's own `fetch` is used.
   */
  publicFetch?: typeof fetch
  /**
   * How an organization's alerts reach its channels. Absent, they are sent
   * from the app's database with `publicFetch` and `emails`. An entry with a
   * schedule of its own passes the one that schedule sends with.
   */
  alerts?: Alerts
  /** Which ways in the instance turns on (`accountProvidersOf` the auth options). */
  accountProviders?: AccountProviders
  /**
   * Makes what a new person nobody invited starts in, at the end of the
   * first-run screens. Absent, an organization with a project in it.
   */
  makeFirstPlace?: MakeFirstPlace
  /**
   * Where uploaded photos' and logos' bytes live. Absent, the database
   * holds them, in the image rows themselves.
   */
  imageStore?: ImageStore
  /**
   * The Cloudflare OAuth client. Absent, `/api/oauth/cloudflare` does not
   * exist; in development without a real client the entries pass the stub.
   */
  cloudflareOAuth?: CloudflareOAuthRuntime
  /** The web app's origin, where the OAuth callback sends the browser back. */
  webUrl?: string
  /**
   * Features the entry point plugs in, each under `/api/ext/<id>` and listed
   * in `GET /api/instance`. The public entries pass none.
   */
  extensions?: readonly AppExtension[]
  /**
   * Open-source features this instance switches off, listed in
   * `GET /api/instance` → `disabled`. An unknown name is refused at startup.
   */
  disabledFeatures?: readonly OssFeature[]
  /**
   * The web page the Cloudflare OAuth callback returns to, as a path template
   * (`/{org}/integrations`). Absent, it is the Connections page the flow
   * started from. A path that could leave the web app is refused at startup.
   */
  oauthReturnPath?: string
  /**
   * Who this entry lets in: people with a session, access keys, or both (the
   * default). A sessions-only entry refuses a key, and an agent app's token
   * anywhere but the MCP endpoint; a keys-only entry has no sign-in routes and
   * refuses a session.
   */
  acceptedAuth?: AcceptedAuth
  /**
   * Where other systems run a workflow, when that is not this API's own
   * `/api/run`: an absolute URL the workflow's id is appended to. Told to the
   * dashboard in `GET /api/instance` → `runUrl`. Refused at startup unless
   * it is an http(s) URL.
   */
  publicRunUrl?: string
  /** What's new's notes; the app's own when absent. The extensions' join them. */
  releaseNotes?: readonly ReleaseNote[]
  /** Deploys report their runs' starts and ends here; absent, they report nothing. */
  runReports?: RunReports
  /** Limits counted across every copy of the app; absent, each copy counts on its own. */
  sharedLimits?: SharedLimits
  /** Keeps work going past the response it began in; absent, nothing cuts it off (Node). */
  runInBackground?: RunInBackground
}

const unheld: RunInBackground = (work) => void work.catch(() => {})

/** Open to anyone, and each request mails someone or stores an app: counted together with the other copies. */
const SHARED_COUNT_PATHS: Readonly<Record<string, string>> = {
  '/api/auth/sign-in/magic-link': '',
  // A count of its own, under the same limit.
  '/api/auth/oauth2/register': 'register:',
}

export function createApp(deps: AppDeps) {
  const alerts =
    deps.alerts ??
    createAlerts({
      senders: createChannelSenders({ fetch: deps.publicFetch, emails: deps.emails }),
      webUrl: deps.webUrl,
      stores: extensionAlertStores(deps.extensions ?? []),
    })
  const log = deps.logger ?? createLogger('app')
  // Resolved once: the overrides come from the environment, and clamping
  // them on every request would be work with one answer.
  const resolvedTestSessionLimits = resolveTestSessionLimits(deps.testSessionLimits)
  const defaultNodeLimit = checkNodeLimit(deps.nodeLimit)
  const imageStore = deps.imageStore ?? databaseImageStore(deps.db)
  const webUrl =
    deps.webUrl ?? (Array.isArray(deps.corsOrigin) ? deps.corsOrigin[0] : deps.corsOrigin) ?? ''
  const extensions = deps.extensions ?? []
  checkExtensions(extensions)
  useExtensionProviders(extensions)
  useExtensionHooks(extensions)
  const nodeRegistry = withExtensionNodes(deps.nodeRegistry, extensions)
  const disabled = checkDisabledFeatures(deps.disabledFeatures ?? [])
  const disabledFeatures: ReadonlySet<OssFeature> = new Set(disabled)
  const oauthReturnPath =
    deps.oauthReturnPath === undefined ? undefined : checkOAuthReturnPath(deps.oauthReturnPath)
  const runUrl = deps.publicRunUrl === undefined ? undefined : checkPublicRunUrl(deps.publicRunUrl)
  const acceptedAuth = deps.acceptedAuth ?? 'both'
  const policy = appPolicyOf(extensions)
  const releaseNotes = newestReleaseNotes(
    [
      deps.releaseNotes ?? RELEASE_NOTES,
      // Typed, but not checked by a parser as fragments are: check them here, at startup.
      ...extensions.map((extension) =>
        checkReleaseNotes(extension.releaseNotes ?? [], `extension "${extension.id}"`),
      ),
    ],
    RELEASE_NOTES_LIMIT,
    // The bundled notes were cut at this month: an older month would come back half.
    deps.releaseNotes ? null : RELEASE_NOTES_SINCE,
  )
  const features = extensions.map((extension) => extension.id)
  const informing = extensions.filter((extension) => extension.settings?.publicInfo)
  // Startup's switches, plus what an extension turned off since: one set per
  // answer it gives, so a request doesn't build a new one.
  let merged: { from: readonly OssFeature[]; set: ReadonlySet<OssFeature> } | null = null
  async function disabledNow(): Promise<ReadonlySet<OssFeature>> {
    const since = await policy.disabledFeatures()
    if (since.length === 0) return disabledFeatures
    if (merged?.from !== since) merged = { from: since, set: new Set([...disabled, ...since]) }
    return merged.set
  }
  const app = new Hono<AppEnv>()

  // Request ID — unique ID for every request, returned in X-Request-Id header
  app.use('*', requestId())

  // Client address, once per request, under the deployment's trust policy —
  // compiled at startup, which also refuses a malformed TRUSTED_PROXIES.
  const clientIpPolicy = compileClientIpPolicy(
    deps.clientIpPolicy ?? { mode: 'proxied', proxySecrets: [], trustedProxies: [] },
  )
  let warnedIgnoredForwarding = false
  let warnedMismatchedProof = false
  app.use('*', async (c, next) => {
    // Read here, before a middleware (the body limit) replaces the request.
    const caller = assistantCalls.get(c.req.raw)
    if (caller) c.set('assistant', caller)
    c.set('agentToolCall', agentToolCalls.has(c.req.raw))
    await next()
  })

  app.use('*', async (c, next) => {
    // A tool's in-process call is limited and logged as the request it serves.
    if (inProcessCallAddress.has(c.req.raw)) {
      c.set('clientIp', inProcessCallAddress.get(c.req.raw))
      return next()
    }
    const peer = deps.connectionAddress?.(c)
    c.set('clientIp', resolveClientIp(c.req, peer, clientIpPolicy))
    // A proof that matches nothing is the more specific story: the proxy was
    // told a different secret. Don't also call that a proxy with no proof.
    if (hasMismatchedProof(c.req, clientIpPolicy)) {
      if (!warnedMismatchedProof) {
        warnedMismatchedProof = true
        log.warn(MISMATCHED_PROOF_WARNING)
      }
    } else if (!warnedIgnoredForwarding && ignoresForwarding(c.req, peer, clientIpPolicy)) {
      warnedIgnoredForwarding = true
      log.warn(IGNORED_FORWARDING_WARNING)
    }
    await next()
  })

  // Request logger — logs method, path, and status for every request
  // Its line is the URL with its query: a sign-in link's `?token=` is redacted like any log line.
  app.use(
    '*',
    honoLogger((line) => console.log(redactText(line))),
  )

  // A served image's own headers, set after secureHeaders' (see routes/images.ts).
  app.use('/api/images/*', imageResponseHeaders)

  // Security headers — X-Content-Type-Options, X-Frame-Options, HSTS, etc.
  app.use('*', secureHeaders())

  // Health check — no auth, no CORS
  app.get('/api/health', (c) => c.json({ status: 'ok', runtime: deps.runtime ?? 'node' }))

  // The app's own origins. The wildcard is for development only: it turns
  // both origin checks off, so it is refused anywhere else.
  const appOrigins = [deps.corsOrigin ?? 'http://localhost:3000'].flat()
  const wildcardOrigin = appOrigins.includes('*')
  if (wildcardOrigin && !deps.isDev) {
    throw new Error(
      'Wildcard CORS origin is not allowed in production (credentials: true). Set CORS_ORIGIN to a specific origin.',
    )
  }

  // CORS — before the auth handler so preflights and response headers apply.
  // The app's origins get credentials; any other origin is answered only for
  // API-key requests (middleware/cors-policy.ts).
  app.use(
    '/api/*',
    wildcardOrigin
      ? cors({
          origin: '*',
          allowHeaders: DASHBOARD_HEADERS,
          allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
          credentials: true,
        })
      : corsPolicy(appOrigins),
  )

  // What this instance turns on and off, for the web app to show or hide features.
  // No session: it names features, nothing about the people using them.
  // An extension's own facts go under `ext[<id>]`, and only when one states some.
  // `registryUrl`, when one was chosen while running: the web server's image
  // policy follows it, and every page's Content-Security-Policy names it anyway.
  // `signInMethods`: the ways in the sign-in page offers, as the auth setup
  // registered them, so the page never guesses from its own environment.
  // `strictCalls`: call nodes name only what AwaitStep deployed, so the canvas
  // offers no Cloudflare side.
  app.get('/api/instance', async (c) => {
    const [disabledSet, registryUrl] = await Promise.all([disabledNow(), policy.registryUrl()])
    const body = {
      features,
      disabled: [...disabledSet],
      ...(deps.accountProviders && { signInMethods: deps.accountProviders }),
      ...(runUrl && { runUrl }),
      ...(registryUrl && { registryUrl }),
      ...(strictCallTargets() && { strictCalls: true }),
    }
    if (informing.length === 0) return c.json(body)
    const ext = Object.fromEntries(
      await Promise.all(
        informing.map(async (extension) => [extension.id, await extension.settings!.publicInfo!()]),
      ),
    )
    return c.json({ ...body, ext })
  })

  // Body size limit — 1MB default for all API routes. The refusal is JSON
  // like every other error here: the default is a plain-text body, which a
  // client parsing JSON cannot read.
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_REQUEST_BYTES,
      onError: (c) => c.json({ error: `Request body exceeds ${MAX_REQUEST_BYTES} bytes` }, 413),
    }),
  )

  // No path segment or query value may hold a NUL (`hasNulInAddress`).
  app.use('/api/*', async (c, next) =>
    hasNulInAddress(c.req.url) ? c.json({ error: 'Invalid address' }, 400) : next(),
  )

  // A session cookie counts on a write only from the app's own origins,
  // whatever the content type (middleware/origin-check.ts).
  if (wildcardOrigin) {
    log.warn('Cross-origin write protection disabled — corsOrigin is set to wildcard')
  } else {
    app.use('/api/*', originCheck(appOrigins))
  }

  // Agent apps sign in only where people do, and only while the instance lets them.
  const agentSignIn = acceptedAuth !== 'keys' ? deps.mcp : undefined
  const agentsOff = async () => (await disabledNow()).has('agents')
  if (agentSignIn) {
    // The sign-in server's agent endpoints answer as absent while switched off.
    for (const path of ['/api/auth/oauth2/*', '/api/auth/jwks', '/api/auth/.well-known/*']) {
      app.use(path, async (c, next) => {
        if (await agentsOff()) return c.json({ error: AGENTS_SWITCHED_OFF }, 404)
        await next()
        if (path === '/api/auth/.well-known/*') c.res = await withoutDpop(c.res)
      })
    }
  }

  // Better-auth handler. Its own limiter guards the sensitive paths (sign-in,
  // sign-up, password and email changes) and records the session address;
  // both read the address this app resolved, never a header a client can set.
  // An app-level limiter used to sit in front of every auth path, sign-out
  // and OAuth callbacks included — removed for this one.
  // A keys-only entry signs no one in.
  if (acceptedAuth !== 'keys') {
    const signInLimit = deps.sharedLimits?.signIn
    app.on(['POST', 'GET'], '/api/auth/*', async (c) => {
      // better-auth's own count of these is per copy of the app.
      const count = c.req.method === 'POST' ? SHARED_COUNT_PATHS[c.req.path] : undefined
      if (
        signInLimit &&
        count !== undefined &&
        !(await signInLimit.take(`${count}${rateLimitKey(c.get('clientIp'))}`))
      ) {
        return c.json({ error: tooManyRequests(60_000) }, 429)
      }
      const headers = headersForAuth(c.req.raw.headers, c.get('clientIp'))
      return deps.auth.handler(new Request(c.req.raw, { headers }))
    })
  }

  // DB + node registry + app config context
  const assistantRuntime = createAssistantRuntime(deps.db, deps.assistant)
  app.use('/api/*', async (c, next) => {
    const assistant = c.get('assistant')
    c.set('db', assistant ? assistantRuntime.draftView(deps.db, assistant) : deps.db)
    c.set('releaseNotes', releaseNotes)
    c.set('disabledFeatures', await disabledNow())
    c.set('startupDisabledFeatures', disabledFeatures)
    c.set('policy', policy)
    if (nodeRegistry) c.set('nodeRegistry', nodeRegistry)
    if (deps.remoteNodeRegistry) c.set('remoteNodeRegistry', deps.remoteNodeRegistry)
    if (deps.appName) c.set('appName', deps.appName)
    c.set('accountProviders', deps.accountProviders)
    c.set('makeFirstPlace', deps.makeFirstPlace ?? makeFirstPlace)
    c.set('cloudflareOAuth', deps.cloudflareOAuth)
    if (deps.deployer) c.set('deployer', deps.deployer)
    if (deps.testSessionRunner) c.set('testSessionRunner', deps.testSessionRunner)
    c.set('testSessionLimits', resolvedTestSessionLimits)
    c.set('defaultNodeLimit', defaultNodeLimit)
    c.set('emails', deps.emails)
    c.set('runReports', deps.runReports)
    c.set('runInBackground', deps.runInBackground ?? unheld)
    if (deps.publicFetch) c.set('publicFetch', deps.publicFetch)
    c.set('alerts', alerts)
    c.set('raiseAlert', (db, alert) => alerts.raise(db, alert, c.get('runInBackground')))
    c.set('imageStore', imageStore)
    c.set('oauthTokens', deps.mcp?.tokens)
    await next()
  })

  // Agent apps: the MCP endpoint, before the router, and the OAuth discovery
  // documents clients look for at the origin's root. The endpoint judges its
  // token like any key's (expiry, revocation, the person's standing now), and
  // every refusal tells the app where to sign the person in again.
  if (agentSignIn) {
    const discovery = async (c: Context<AppEnv>) =>
      (await agentsOff())
        ? c.json({ error: AGENTS_SWITCHED_OFF }, 404)
        : withoutDpop(await deps.auth.handler(c.req.raw))
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/*',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-authorization-server/*',
    ]) {
      app.on(['GET', 'HEAD'], path, discovery)
    }
    app.post(
      '/api/mcp',
      async (c, next) => {
        if (featureOff(c, 'agents')) return c.json({ error: AGENTS_SWITCHED_OFF }, 404)
        await next()
      },
      mcpChallenge(agentSignIn.challenge),
      createAuthMiddleware(deps.auth, 'keys'),
      // Per connection, after its token was judged: one app's loop never spends another's.
      createRateLimiter({
        windowMs: 60_000,
        max: MCP_CALLS_PER_MINUTE,
        keyGenerator: (c) => `mcp:${c.get('apiKey')?.id ?? 'none'}`,
      }),
      mcpRoute(async (c, request) => app.fetch(request, c.env), {
        ...(agentSignIn.tools && { tools: agentSignIn.tools }),
        ...(agentSignIn.instructions && { instructions: agentSignIn.instructions }),
        ...deps.agentApps,
      }),
    )
    // Stateless: no stream to open with GET and no session to end with DELETE.
    app.on(['GET', 'DELETE'], '/api/mcp', (c) => {
      if (featureOff(c, 'agents')) return c.json({ error: AGENTS_SWITCHED_OFF }, 404)
      c.header('Allow', 'POST')
      return c.json({ error: 'Send MCP requests with POST' }, 405)
    })
  }

  // Uploaded images, before the router: they are served without a session.
  app.route('/api/images', images)

  // Before the router too: a deployed workflow has a token of its own, not a session or a key.
  if (deps.runReports) {
    app.route(RUN_REPORTS_PATH, runReportRoutes(deps.runReports, deps.sharedLimits?.runReports))
  }

  // The local Cloudflare OAuth stand-in. Development only: `isDev` is false in
  // both deployed entries, and a real client config never sets `stub`.
  if (deps.isDev && deps.cloudflareOAuth?.stub) {
    app.route(
      '/dev/cloudflare-oauth',
      createCloudflareOAuthStub({
        clientId: deps.cloudflareOAuth.clientId,
        clientSecret: deps.cloudflareOAuth.clientSecret,
        redirectUri: deps.cloudflareOAuth.redirectUri,
      }),
    )
  }

  // Routes (auth + ownership middleware registered inside)
  app.route(
    '/api',
    createRouter(deps.auth, {
      ...(deps.enableLocalDev !== undefined && { enableLocalDev: deps.enableLocalDev }),
      ...(deps.localDevHost && { localDevHost: deps.localDevHost }),
      ...(deps.sharedLimits?.inviteEmails && { inviteEmails: deps.sharedLimits.inviteEmails }),
      ...(deps.cloudflareOAuth && { cloudflareOAuth: deps.cloudflareOAuth }),
      webUrl,
      ...(oauthReturnPath && { oauthReturnPath }),
      extensions,
      acceptedAuth,
      assistant: {
        runtime: assistantRuntime,
        fetchApp: async (c, request) => app.fetch(request, c.env),
      },
    }),
  )

  // Error handler
  app.onError((err, c) => {
    // An HTTPException already carries the answer — Hono's own middleware
    // throws them to refuse a request. Reporting one as a 500 blames the
    // server for something it refused correctly, and buries the status the
    // client needed. So the response it carries is kept, headers included:
    // a `WWW-Authenticate` or `Retry-After` is the useful half of some
    // refusals. Only a non-JSON body is replaced, because every other
    // error here is JSON and a client that parses one would choke on the
    // plain-text default.
    if (err instanceof HTTPException) {
      const res = err.getResponse()
      if (res.headers.get('content-type')?.includes('application/json')) return res
      const headers = new Headers(res.headers)
      headers.set('content-type', 'application/json; charset=UTF-8')
      headers.delete('content-length')
      return new Response(
        JSON.stringify({ error: err.message || res.statusText || 'Request refused' }),
        {
          status: res.status,
          headers,
        },
      )
    }
    const reqId = c.get('requestId')
    log.error(err.message, { requestId: reqId, method: c.req.method, path: c.req.path })
    return c.json(
      {
        error: deps.isDev ? err.message : 'Internal server error',
        ...(reqId && { requestId: reqId }),
      },
      500,
    )
  })

  return app
}

export type App = ReturnType<typeof createApp>
