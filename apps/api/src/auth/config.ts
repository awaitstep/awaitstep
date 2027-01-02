import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { jwt, magicLink, organization, twoFactor } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import { mcp } from '@better-auth/mcp'
import { cimd } from '@better-auth/cimd'
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider'
import { CLIENT_IP_HEADER } from '../lib/client-ip.js'
import { AGENT_ACCESS_TOKEN_SECONDS, AGENT_GRANT_LIFETIME_MS } from '../lib/agent-grants.js'
import {
  MAX_PERSON_NAME,
  cleanName,
  organizationNameProblem,
  personNameProblem,
} from '../lib/names.js'
import { orgSlugProblem } from '../lib/slugs.js'
import {
  describeUserAgent,
  CONFIRM_EACH_TIME_MS,
  CONFIRM_REQUIRED,
  type ConfirmWays,
  ONLY_WAY_IN,
  SIGN_IN_CHALLENGE_FAILED,
  SIGN_IN_CHALLENGE_HEADER,
  SECOND_STEP_SETUP_MESSAGE,
  SECOND_STEP_SETUP_REQUIRED,
  type AccountProviders,
  type ChallengedSignIn,
} from '@awaitstep/ir'
import { isProviderImageUrl } from '@awaitstep/storage'
import { createLogger } from '../lib/logger.js'
import type { AccessPolicy } from '../lib/access-policy.js'
import type { SendOptions } from '../lib/email-transport.js'
import type { MagicLinkMail } from '../types.js'
import type { SharedLimit } from '../lib/shared-limit.js'
import { createBudget } from '../middleware/rate-limit.js'
import {
  CHALLENGED_PATHS,
  CHALLENGE_FAILED_MESSAGE,
  MAX_CHALLENGE_TOKEN,
  type SignInChallenge,
} from '../lib/sign-in-challenge.js'
import {
  CONFIRM_EACH_TIME_PATHS,
  CONFIRM_FIRST,
  CONFIRM_FIRST_PATHS,
  FIRST_WAY_PATHS,
  NOT_ON,
  NO_NEW_SESSION,
  PASSKEY_NAME_PATHS,
  PASSKEY_NAME_RULE,
  PASSKEY_SIGN_IN,
  PROVING_PATHS,
  SECOND_STEP_EVENTS,
  SERVER_ONLY_PATHS,
  SESSION_SWAP_PATHS,
  SIGN_IN_AGAIN,
  SIGN_IN_AGAIN_MESSAGE,
  SWAP_AFTER_PATHS,
  TURN_OFF_PATH,
  USE_CONFIRM,
  isPasskeyName,
  passkeyAnswer,
  sessionAnswer,
} from './second-step-paths.js'

export { CONFIRM_FIRST, PASSKEY_NAME_MAX } from './second-step-paths.js'

/** The access-token claim naming the grant (an `oauth` key row) a token acts as. */
export const GRANT_CLAIM = 'awaitstep_grant'

/** What an app may say of itself when it registers: names, addresses and scopes, with room to spare. */
export const MAX_AGENT_APP_CHARS = 16 * 1024

export const DPOP_UNSUPPORTED = 'Tokens bound to a key (DPoP) aren’t supported; use bearer tokens'

/** The token endpoint's answer for a grant revoked or run out: the app signs in again. */
export const GRANT_ENDED = 'This app’s access ended; connect it again'

/** The dashboard's page for a sign-in that failed with nowhere to go back to. */
export const AUTH_ERROR_PAGE = '/oauth/error'

export const NO_PENDING_GRANT = 'Choose what the app may do on the consent page first'

/**
 * The sign-in server's paths no HTTP caller may use. Managing clients,
 * consents and resources is this app's own business (a person's grants live
 * in the keys tables); the plugins' session-only endpoints would otherwise let
 * any signed-in person create or change OAuth clients. OpenID logout and the
 * JWT plugin's session-to-JWT exchange have no use here either.
 */
export const CLOSED_AGENT_AUTH_PATHS = [
  '/token',
  '/oauth2/create-client',
  '/oauth2/get-client',
  '/oauth2/get-clients',
  '/oauth2/update-client',
  '/oauth2/delete-client',
  '/oauth2/client/rotate-secret',
  '/oauth2/client/rotate-keys',
  '/oauth2/get-consent',
  '/oauth2/get-consents',
  '/oauth2/update-consent',
  '/oauth2/delete-consent',
  '/oauth2/end-session',
  '/oauth2/end-session/confirm',
  '/admin/oauth2/create-client',
  '/admin/oauth2/update-client',
  '/admin/oauth2/resources',
]

/**
 * Agent apps (MCP clients) signing people in. The person picks what the app
 * may reach on the consent page; that choice is a key row with no secret,
 * and the access token names it.
 */
export interface OAuthProviderOptions {
  /** The MCP endpoint's URL: tokens are issued for it alone. */
  resource: string
  /** Where sign-in resumes the authorization, and where the person grants access (paths). */
  loginPage: string
  consentPage: string
  /** The grant this session just approved, and its app: the consent is recorded under it. */
  grantForSession: (sessionId: string) => Promise<{ id: string; clientId: string } | null>
  /**
   * Asked at every token, refreshes included: whether `userId`'s grant is
   * still live. A live one stops waiting, so the next authorization from this
   * session asks again instead of reusing it.
   */
  claimGrant: (grantId: string, userId: string) => Promise<boolean>
  /** Fetches a client's metadata document; absent, clients register first. */
  fetchClientMetadata?: ClientMetadataResourceFetch
}

/** A store better-auth's limiter counts in: one request against `key`'s window, decided in one step. */
export interface AuthRateLimitStorage {
  consume(
    key: string,
    rule: { window: number; max: number },
  ): Promise<{ allowed: boolean; retryAfter: number | null }>
}

export interface AuthOptions {
  baseURL: string
  /** Absent, no OAuth provider exists. */
  oauthProvider?: OAuthProviderOptions
  /**
   * Other hosts the app is opened at, through a proxy (the dev server, a
   * tunnel): the auth URLs then follow the request's host, `baseURL`'s or one
   * of these, read from the proxy's forwarding headers; any other host gets
   * `baseURL`. For a dev server only: a client can set those headers.
   */
  hosts?: string[]
  secret: string
  database: unknown
  trustedOrigins?: string[]
  /**
   * Where the dashboard is opened, when that is not `baseURL`: passkeys are
   * bound to this host and accepted from this origin only.
   */
  webUrl?: string
  /**
   * The page a sign-in that failed with nowhere to go back to is shown on, given `?error=<code>`: a path
   * of the dashboard, or a full address. The dashboard's own page when absent.
   */
  errorPage?: string
  /**
   * Whether this session must confirm with its authenticator app or passkey
   * before a sensitive change. Read by the hook on better-auth's own
   * sensitive paths; without it nobody is asked. `windowMs` is how long ago
   * a confirmation still counts, when shorter than usual.
   */
  secondStepCheck?: (
    session: { id: string; userId: string; createdAt: Date | string },
    windowMs?: number,
  ) => Promise<{ ways: ConfirmWays | null; signInAgain: boolean }>
  github?: { clientId: string; clientSecret: string }
  google?: { clientId: string; clientSecret: string }
  sendMagicLink?: (data: MagicLinkMail, options?: SendOptions) => Promise<void>
  /**
   * Counts the sign-in links one caller has had sent to one email address across every copy of the app;
   * absent, each copy counts on its own (`SIGN_IN_LINKS_PER_ADDRESS`).
   */
  signInAddressLimit?: SharedLimit
  /**
   * Counts the sign-in links sent to one inbox an hour, from every caller, across every copy of the
   * app; absent, each copy counts on its own (`SIGN_IN_LINKS_PER_ADDRESS_HOURLY`).
   */
  signInInboxLimit?: SharedLimit
  /**
   * Keeps work going after the response, e.g. a Worker's `waitUntil`. Without
   * it the work runs on unawaited, which is fine for a long-running server.
   */
  runInBackground?: (task: Promise<unknown>) => void
  /**
   * better-auth's limiter on sign-in, sign-up and the password/email-change
   * paths. Decided by the entry point: left to better-auth it follows
   * NODE_ENV, which a Worker typically does not set.
   */
  rateLimit?: boolean
  /**
   * Where better-auth's limiter counts. Absent, in this process's memory; an
   * entry serving from several processes passes one they all share, or each
   * would allow the full count on its own.
   */
  rateLimitStorage?: AuthRateLimitStorage
  /**
   * Why an organization may not be deleted right now (projects still in it),
   * or null. Read by the deletion hook; without it any owner may delete.
   */
  deleteOrganizationProblem?: (organizationId: string) => Promise<string | null>
  /** Called once a session is created — a sign-in — for the audit log (B7). */
  onSessionCreated?: (session: {
    id: string
    userId: string
    ipAddress?: string | null
  }) => Promise<void>
  /** Called once an organization exists, with who created it. */
  onOrganizationCreated?: (data: { organizationId: string; userId: string }) => Promise<void>
  /** Called once an owner or admin changed the organization's name or URL, for the audit log. */
  onOrganizationUpdated?: (data: {
    organization: { id: string; name: string; slug: string }
    user: { id: string; name: string; email: string }
  }) => Promise<void>
  /**
   * Why this person may not create another organization (they own too many), or null. The first run
   * makes one only for someone in none and doesn't ask this: a rule for it belongs on `accessPolicy`.
   */
  createOrganizationProblem?: (userId: string) => Promise<string | null>
  /**
   * Why this person may not delete their account right now (the orgs they
   * own alone), or null. Read by the deletion hook; without it anyone may.
   */
  deleteUserProblem?: (userId: string) => Promise<string | null>
  /**
   * Gives up what must never be left without someone (an organization's ownership), once nothing else
   * stops the deletion: null when done, or why it can't be, with nothing changed. Its check is in its
   * write, where `deleteUserProblem` can be out of date by the time the account goes.
   */
  giveUpOwnership?: (userId: string) => Promise<string | null>
  /**
   * The person's own account changed — a provider connected or disconnected,
   * the account about to be deleted — for the audit log (B10). Deletion is
   * reported before it happens, while their memberships still say where.
   */
  onAccountEvent?: (event: AccountEvent) => Promise<void>
  /**
   * An account or organization was deleted: its uploaded images go too.
   * Called after the deletion; a failure is the callee's to log.
   */
  onImageOwnerDeleted?: (owner: { kind: 'user' | 'org'; id: string }) => Promise<void>
  /**
   * Who may sign up, sign in and create organizations, and what they must do
   * first: the app's extensions' policy (`AppExtension.access`). Absent,
   * anyone may, as before.
   */
  accessPolicy?: AccessPolicy
  /**
   * What an email-link or provider sign-in must answer before it starts: the
   * app's extensions' challenge (`AppExtension.signInChallenge`). Absent,
   * nothing is asked.
   */
  signInChallenge?: SignInChallenge
}

export interface AccountEvent {
  event:
    | 'account.method_connect'
    | 'account.method_disconnect'
    | 'account.delete'
    | 'account.authenticator_on'
    | 'account.authenticator_off'
    | 'account.passkey_add'
    | 'account.passkey_remove'
  userId: string
  provider?: string
  /** The resolved client address, when the event came with a request. */
  ip?: string | null
}

/** An organization's name as stored, or a refusal: it stands in invitations and other people's lists. */
function organizationName(value: unknown): string {
  if (typeof value !== 'string') throw new APIError('BAD_REQUEST', { message: 'A name is text' })
  const name = cleanName(value)
  const problem = organizationNameProblem(name)
  if (problem) throw new APIError('BAD_REQUEST', { message: problem })
  return name
}

function refuseBadOrgSlug(slug: unknown): void {
  const problem = orgSlugProblem(slug)
  if (problem) throw new APIError('BAD_REQUEST', { message: problem })
}

// Photos and logos are uploaded through `PUT /api/account/photo` and
// `PUT /api/orgs/:orgId/logo`, which check the bytes and store them. Through
// better-auth an image may only be cleared: any other value — a data URL, a
// remote URL that could track whoever views it — is refused.
function refuseImageValue(value: unknown, what: 'photo' | 'logo', route: string): void {
  if (value === undefined || value === null || value === '') return
  throw new APIError('BAD_REQUEST', { message: `Upload the ${what} with PUT ${route}` })
}

const PHOTO_ROUTE = '/api/account/photo'
const LOGO_ROUTE = '/api/orgs/:orgId/logo'

/** Where and when a sign-in link was asked for, for its mail; no device when the request names none. */
export function signInAsked(
  request: Request | undefined,
  now: Date = new Date(),
): Pick<MagicLinkMail, 'device' | 'requestedAt'> {
  const agent = request?.headers.get('user-agent')
  const device = agent ? describeUserAgent(agent).device : undefined
  return {
    ...(device && device !== 'Unknown device' && { device }),
    requestedAt: now.toISOString(),
  }
}

/** The address app.ts resolved for this request, as better-auth's hooks see it. */
function requestIp(request: Request | undefined): string | null {
  return request?.headers.get(CLIENT_IP_HEADER) ?? null
}

/** Refuses the sign-in unless the request's challenge answer holds; a check that throws refuses too. */
async function requireChallenge(
  challenge: SignInChallenge,
  request: Request,
  method: ChallengedSignIn,
): Promise<void> {
  const sent = request.headers.get(SIGN_IN_CHALLENGE_HEADER)
  const token = sent && sent.length <= MAX_CHALLENGE_TOKEN ? sent : null
  const passed = await challenge
    .verify({ token, ip: requestIp(request), method })
    .catch((err: unknown) => {
      authLog.error('The sign-in challenge could not be checked', {
        error: err instanceof Error ? err.message : String(err),
      })
      return false
    })
  if (passed !== true) {
    throw new APIError('FORBIDDEN', {
      message: CHALLENGE_FAILED_MESSAGE,
      code: SIGN_IN_CHALLENGE_FAILED,
    })
  }
}

// Members and invitations are managed through this API's own routes
// (`/api/members`, `/api/invitations`), which write the project and
// workspace rows better-auth knows nothing about, in one unit with the
// member row. Its own endpoints for them are closed, so there is one path.
// `addMember` has no hook here: better-auth calls it for the creator of a
// new organization, and closing it closed organization creation.
const USE_THE_API = 'Members and invitations are managed through the AwaitStep API'

const USE_THE_ACCOUNT_API =
  'Not available: sessions and your account are managed through /api/account'

function closed(): never {
  throw new APIError('FORBIDDEN', { message: USE_THE_API })
}

// Leaving has no organization hook, so it is closed at the request: a
// member's rows below the organization must go with the member row, which
// `/organization/leave` would not do — `POST /api/account/orgs/:id/leave`
// does (B10). The two reads that hand every member the organization's
// pending invitations — whose ids are the invite links — are closed the same
// way; this API lists invitations to owners and admins.
//
// Sessions are listed and signed out through `/api/account/sessions` by id:
// better-auth's own session routes hand the browser every session's bearer
// token and take one back to revoke it; `/update-session` answers the same
// object (and no session field takes input). The provider-token reads hand
// script the person's own GitHub or Google tokens, which nothing here uses.
// The delete-account callback goes too: nothing here mails a deletion link,
// so it could only be a second way in.
const CLOSED_PATHS = new Set([
  '/organization/leave',
  '/organization/get-full-organization',
  '/organization/list-invitations',
  // The member roster with every address in it: `/api/members?org=` answers
  // that for a person, and sends an address only where the viewer may see it.
  '/organization/list-members',
])

/** Your account's closed paths (B10), with a refusal that says where to go instead. */
const CLOSED_ACCOUNT_PATHS = new Set([
  '/list-sessions',
  '/revoke-session',
  '/revoke-sessions',
  '/revoke-other-sessions',
  '/update-session',
  '/get-access-token',
  '/refresh-token',
  '/account-info',
  '/delete-user/callback',
  // Answers every passkey with its public key: `GET /api/account` lists them without.
  '/passkey/list-user-passkeys',
  // Hands the authenticator's secret to whoever holds the session.
  '/two-factor/get-totp-uri',
  // Recovery codes are shown once, as the authenticator is set up. Someone
  // who has lost the app confirms with one of them; new ones would need the
  // app they no longer have.
  '/two-factor/generate-backup-codes',
  // Codes by email or SMS: not offered.
  '/two-factor/send-otp',
  '/two-factor/verify-otp',
])

// better-auth's own lines (a failed query quotes its params: a sign-in
// token, an email) go through the app's logger, which redacts them.
const authLog = createLogger('auth')

/** better-auth's `logger` option: its lines, through the app's redacting logger. */
export const betterAuthLogger = {
  log: (level: 'debug' | 'info' | 'warn' | 'error', message: string, ...args: unknown[]) => {
    authLog[level](message, args.length === 0 ? undefined : args.length === 1 ? args[0] : args)
  },
}

export function createAuth(options: AuthOptions) {
  const trustedOrigins = options.trustedOrigins ?? [options.baseURL]
  const webUrl = options.webUrl ?? options.baseURL
  const errorPage = options.errorPage ?? AUTH_ERROR_PAGE
  const mayMailLink = signInLinkGate(
    options.signInAddressLimit,
    (inbox) => {
      // Nothing tells the person asking: this line is how an operator learns why no mail went out. The
      // domain alone, so the log names no one.
      authLog.warn('A sign-in link was withheld: too many asked for one address', {
        domain: inbox.slice(inbox.lastIndexOf('@') + 1),
      })
    },
    options.signInInboxLimit,
  )
  /**
   * The access policy refuses a sign-up or sign-in. Where a browser is following a
   * link (the emailed link, a provider's way back) it is sent to the sign-in
   * page with the reason's code; a call gets the reason itself.
   */
  function policyRefusal(
    context: { path?: string; redirect: (url: string) => unknown } | null | undefined,
    message: string,
  ): unknown {
    const code = options.accessPolicy?.refusalCode(message)
    const path = context?.path ?? ''
    const followsLink =
      path === '/magic-link/verify' ||
      path.startsWith('/callback/') ||
      path.startsWith('/oauth2/callback/')
    if (context && code && followsLink) {
      return context.redirect(`${new URL('/sign-in', webUrl).toString()}?error=${code}`)
    }
    return new APIError('FORBIDDEN', { message })
  }
  // A passkey prompt answered while signed in: the session it replaces, to
  // sign out once the new one exists. Keyed by the request's own context.
  const replacedSessions = new WeakMap<object, { token: string; userId: string }>()
  // Requests that set a way to confirm up (the code that turns the
  // authenticator on, a passkey being added) rather than use one.
  const settingUp = new WeakSet<object>()
  return betterAuth({
    basePath: '/api/auth',
    logger: betterAuthLogger,
    // Only hosts other than `baseURL`'s own make it follow the request: a
    // fixed base URL is what the MCP token check needs to name the issuer.
    baseURL: options.hosts?.some((host) => host !== new URL(options.baseURL).host)
      ? {
          allowedHosts: [...new Set([new URL(options.baseURL).host, ...options.hosts])],
          fallback: options.baseURL,
          // From the request, so one cookie name serves http and https alike.
          protocol: 'auto',
        }
      : options.baseURL,
    secret: options.secret,
    database: options.database as Parameters<typeof betterAuth>[0]['database'],
    trustedOrigins,
    // Followed hosts serve the dashboard themselves: a path stays on the one the person is at.
    onAPIError: { errorURL: options.hosts ? errorPage : new URL(errorPage, webUrl).href },
    ...(options.oauthProvider && { disabledPaths: CLOSED_AGENT_AUTH_PATHS }),
    plugins: [
      ...(options.sendMagicLink
        ? [
            magicLink({
              // The check and the send happen after the answer, so neither
              // its words nor how long it takes say whether mail went out.
              // No mail where the instance would not let the address in.
              sendMagicLink: (data, ctx) => {
                // Read now: the request is gone by the time the mail is sent.
                const asked = signInAsked(ctx?.request)
                const caller =
                  (ctx?.request?.headers ?? ctx?.headers)?.get(CLIENT_IP_HEADER) ?? null
                const failed = (err: unknown) =>
                  authLog.error('Failed to send a sign-in link', {
                    error: err instanceof Error ? err.message : String(err),
                  })
                ctx!.context.runInBackground(
                  (async () => {
                    if (await options.accessPolicy?.emailLinkWithheld(data.email)) return
                    if (!(await mayMailLink(data.email, caller))) return
                    await options.sendMagicLink!({ ...data, ...asked }, { onLate: failed })
                  })().catch(failed),
                )
              },
            }),
          ]
        : []),
      // An authenticator app confirms sensitive changes; it is never asked at
      // sign-in (the plugin only challenges password sign-ins, which are off).
      // Nobody here has a password, so none is asked to turn it on or off.
      twoFactor({
        issuer: 'AwaitStep',
        allowPasswordless: true,
        backupCodeOptions: { amount: 8, storeBackupCodes: 'encrypted' },
      }),
      // A passkey signs in on its own, with the device's own check.
      passkey({
        rpID: new URL(webUrl).hostname,
        rpName: 'AwaitStep',
        // Only where the dashboard is opened: a trusted origin for requests is
        // not thereby one whose page may answer for a passkey.
        origin: new URL(webUrl).origin,
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      }),
      ...(options.oauthProvider ? oauthProviderPlugins(options.oauthProvider) : []),
      organization({
        allowUserToCreateOrganization: true,
        // An organization's slug is the first segment of every dashboard URL
        // and is globally unique (better-auth refuses a taken one). It keeps
        // to the same rule as projects and workspaces: the slug shape, and
        // never a page the app already serves at the top level (`/settings`,
        // `/sign-in`, …). The client sends the name slugified; a collision
        // comes back as better-auth's "slug already taken".
        organizationHooks: {
          beforeCreateOrganization: async ({ organization, user }) => {
            // Checked before better-auth's own insert, which can't carry a guard: creates sent
            // at the same moment can end a few over a limit, no more than the rate limit allows.
            const [policy, own] = await Promise.all([
              options.accessPolicy?.createOrganizationProblem(user),
              options.createOrganizationProblem?.(user.id),
            ])
            const problem = policy ?? own
            if (problem) throw new APIError('FORBIDDEN', { message: problem })
            refuseBadOrgSlug(organization.slug)
            refuseImageValue(organization.logo, 'logo', LOGO_ROUTE)
            return { data: { name: organizationName(organization.name) } }
          },
          afterCreateOrganization: async ({ organization, user }) => {
            await options.onOrganizationCreated?.({
              organizationId: organization.id,
              userId: user.id,
            })
          },
          beforeUpdateOrganization: async ({ organization }) => {
            if (organization.slug !== undefined) refuseBadOrgSlug(organization.slug)
            refuseImageValue(organization.logo, 'logo', LOGO_ROUTE)
            if (organization.name === undefined) return
            return { data: { name: organizationName(organization.name) } }
          },
          afterUpdateOrganization: async ({ organization, user }) => {
            if (!organization) return
            await options.onOrganizationUpdated?.({ organization, user })
          },
          beforeDeleteOrganization: async ({ organization }) => {
            const problem = await options.deleteOrganizationProblem?.(organization.id)
            if (problem) throw new APIError('CONFLICT', { message: problem })
          },
          afterDeleteOrganization: async ({ organization }) => {
            await options.onImageOwnerDeleted?.({ kind: 'org', id: organization.id })
          },
          beforeCreateInvitation: async () => closed(),
          beforeAcceptInvitation: async () => closed(),
          beforeRejectInvitation: async () => closed(),
          beforeCancelInvitation: async () => closed(),
          beforeRemoveMember: async () => closed(),
          beforeUpdateMemberRole: async () => closed(),
        },
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (CLOSED_PATHS.has(ctx.path)) closed()
        if (CLOSED_ACCOUNT_PATHS.has(ctx.path)) {
          throw new APIError('FORBIDDEN', { message: USE_THE_ACCOUNT_API })
        }
        // A sign-in over HTTP answers the instance's challenge first; a call
        // from this server carries no request and is not asked.
        const challenged = Object.hasOwn(CHALLENGED_PATHS, ctx.path)
          ? CHALLENGED_PATHS[ctx.path]
          : undefined
        if (challenged && options.signInChallenge && ctx.request) {
          await requireChallenge(options.signInChallenge, ctx.request, challenged)
        }
        // The organization plugin's endpoints wait for a second step, as the
        // API's do; the list stays, since the shell reads it on every page.
        if (
          options.accessPolicy &&
          ctx.path.startsWith('/organization/') &&
          ctx.path !== '/organization/list'
        ) {
          const current = await getSessionFromCtx(ctx)
          if (current && (await options.accessPolicy.secondStepMissing(current.user))) {
            throw new APIError('FORBIDDEN', {
              message: SECOND_STEP_SETUP_MESSAGE,
              code: SECOND_STEP_SETUP_REQUIRED,
            })
          }
        }
        // No tokens bound to an app's key (DPoP): see `withoutDpop`.
        if (options.oauthProvider && ctx.path === '/oauth2/token' && ctx.headers?.get('dpop')) {
          throw new APIError('BAD_REQUEST', {
            error: 'invalid_dpop_proof',
            error_description: DPOP_UNSUPPORTED,
          })
        }
        // Anyone may register an app, and what it says of itself is stored.
        if (
          options.oauthProvider &&
          ctx.path === '/oauth2/register' &&
          JSON.stringify(ctx.body ?? null).length > MAX_AGENT_APP_CHARS
        ) {
          throw new APIError('BAD_REQUEST', {
            error: 'invalid_client_metadata',
            error_description: `An app’s registration may hold at most ${MAX_AGENT_APP_CHARS} characters.`,
          })
        }
        if (
          options.oauthProvider &&
          ctx.path === '/oauth2/register' &&
          (ctx.body as { dpop_bound_access_tokens?: unknown } | undefined)
            ?.dpop_bound_access_tokens === true
        ) {
          throw new APIError('BAD_REQUEST', {
            error: 'invalid_client_metadata',
            error_description: DPOP_UNSUPPORTED,
          })
        }
        // Accepting is only for the grant this session approved just before,
        // for this app: a consent under no grant, or another app's, would
        // record the wrong access.
        if (ctx.path === '/oauth2/consent' && options.oauthProvider) {
          const body = ctx.body as { accept?: unknown; oauth_query?: unknown } | undefined
          if (body?.accept === true) {
            const current = await getSessionFromCtx(ctx)
            const pending =
              current && (await options.oauthProvider.grantForSession(current.session.id))
            const asked =
              typeof body.oauth_query === 'string'
                ? new URLSearchParams(body.oauth_query).get('client_id')
                : null
            if (!pending || pending.clientId !== asked) {
              throw new APIError('FORBIDDEN', { message: NO_PENDING_GRANT })
            }
          }
        }
        if (PASSKEY_NAME_PATHS.has(ctx.path)) {
          const name =
            (ctx.body as { name?: unknown } | undefined)?.name ??
            (ctx.query as { name?: unknown } | undefined)?.name
          if (name !== undefined && !isPasskeyName(name)) {
            throw new APIError('BAD_REQUEST', { message: PASSKEY_NAME_RULE })
          }
        }
        // A call from this server carries no request; one over HTTP does.
        if (SERVER_ONLY_PATHS.has(ctx.path) && ctx.request) {
          throw new APIError('FORBIDDEN', { message: USE_CONFIRM })
        }
        // The plugin would make a second session beside this one, unswapped.
        if (
          ctx.path === '/passkey/verify-registration' &&
          (ctx.body as { createSession?: unknown } | undefined)?.createSession !== undefined
        ) {
          throw new APIError('BAD_REQUEST', { message: NO_NEW_SESSION })
        }
        // Setting a way to confirm up is not confirming with it: what follows
        // (turning it off again, new recovery codes) is still asked about.
        if (ctx.path === '/passkey/verify-registration') settingUp.add(ctx.context)
        if (ctx.path === '/two-factor/verify-totp') {
          const current = await getSessionFromCtx(ctx)
          const on = (current?.user as { twoFactorEnabled?: boolean | null } | undefined)
            ?.twoFactorEnabled
          if (current && !on) settingUp.add(ctx.context)
        }
        // With no authenticator there is nothing to turn off, and the call
        // would still swap the session.
        if (ctx.path === TURN_OFF_PATH) {
          const current = await getSessionFromCtx(ctx)
          const on = (current?.user as { twoFactorEnabled?: boolean | null } | undefined)
            ?.twoFactorEnabled
          if (current && !on) throw new APIError('BAD_REQUEST', { message: NOT_ON })
        }
        if (ctx.path === PASSKEY_SIGN_IN) {
          const current = await getSessionFromCtx(ctx)
          if (current) {
            replacedSessions.set(ctx.context, {
              token: current.session.token,
              userId: current.user.id,
            })
          }
        }
        if (CONFIRM_FIRST_PATHS.has(ctx.path) && options.secondStepCheck) {
          const current = await getSessionFromCtx(ctx)
          const check =
            current &&
            (await options.secondStepCheck(
              {
                id: current.session.id,
                userId: current.user.id,
                createdAt: current.session.createdAt,
              },
              CONFIRM_EACH_TIME_PATHS.has(ctx.path) ? CONFIRM_EACH_TIME_MS : undefined,
            ))
          if (check && check.ways) {
            throw new APIError('FORBIDDEN', {
              message: CONFIRM_FIRST,
              code: CONFIRM_REQUIRED,
              ways: check.ways,
            })
          }
          if (check && check.signInAgain && FIRST_WAY_PATHS.has(ctx.path)) {
            throw new APIError('FORBIDDEN', { message: SIGN_IN_AGAIN_MESSAGE, code: SIGN_IN_AGAIN })
          }
        }
      }),
      // The session object carries its bearer token, and the cookie is
      // httpOnly for a reason: the answer the browser reads leaves it out.
      // The raw client address is the account page's to show, masked.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.context.returned instanceof APIError) return
        if (ctx.path === PASSKEY_SIGN_IN) {
          // Confirming with a passkey makes a new session: the old one goes.
          const replaced = replacedSessions.get(ctx.context)
          if (replaced && ctx.context.newSession) {
            await ctx.context.internalAdapter.deleteSession(replaced.token)
          }
          // The plugin answers the whole session row; the page needs none of it.
          const answer = ctx.context.returned as { session?: Record<string, unknown> } | null
          if (!answer || typeof answer !== 'object' || !answer.session) return
          return ctx.json({ ...answer, session: sessionAnswer(answer.session) })
        }
        // A right code, or a passkey just added: the session is swapped for a
        // new, confirmed one (stamped as it is made), and the old one is gone.
        if (SWAP_AFTER_PATHS.has(ctx.path) && !ctx.context.newSession) {
          const current = ctx.context.session ?? (await getSessionFromCtx(ctx))
          if (current) {
            const { token } = current.session
            const session = await ctx.context.internalAdapter.createSession(
              current.user.id,
              false,
              current.session,
            )
            await setSessionCookie(ctx, { session, user: current.user })
            await ctx.context.internalAdapter.deleteSession(token)
          }
        }
        const event = SECOND_STEP_EVENTS[ctx.path]
        if (event) {
          const current = ctx.context.session
          if (current) {
            await options.onAccountEvent?.({
              event,
              userId: current.user.id,
              ip: requestIp(ctx.request),
            })
          }
        }
        if (ctx.path === '/passkey/verify-registration' || ctx.path === '/passkey/update-passkey') {
          const returned = ctx.context.returned as Record<string, unknown> | null
          if (!returned || typeof returned !== 'object') return
          const row = (returned['passkey'] ?? returned) as Record<string, unknown>
          return ctx.json(passkeyAnswer(row))
        }
        if (ctx.path !== '/get-session') return
        const returned = ctx.context.returned as { session?: Record<string, unknown> } | null
        if (!returned || typeof returned !== 'object' || !returned.session) return
        return ctx.json({ ...returned, session: sessionAnswer(returned.session) })
      }),
    },
    // The email address is the account (B10): it never changes, and Google or
    // GitHub join it only with that same, verified address — at sign-in
    // (implicit linking, better-auth's default) and from Sessions and
    // sign-in (`allowDifferentEmails` stays off). With magic links on, the
    // address alone still signs in, so the last provider may be disconnected;
    // without them it stays, and the way out is deleting the account.
    account: {
      accountLinking: {
        enabled: true,
        allowDifferentEmails: false,
        allowUnlinkingAll: Boolean(options.sendMagicLink),
      },
    },
    session: {
      // When this session last proved a second step. Written by the hooks
      // below and `POST /api/account/confirm`; never sent to the browser.
      additionalFields: {
        confirmedAt: { type: 'string', required: false, input: false, returned: false },
      },
    },
    user: {
      // Null until the first-run screens (/welcome) are done; only
      // `POST /api/account/onboarding/complete` sets it.
      additionalFields: {
        onboardedAt: { type: 'string', required: false, input: false },
      },
      changeEmail: { enabled: false },
      deleteUser: {
        enabled: true,
        // The only owner of an organization can't leave it ownerless.
        // better-auth's fresh-session rule (signed in within a day) stays.
        beforeDelete: async (user, request) => {
          // Independent checks: asked together, the core's reason first.
          const [own, policy] = await Promise.all([
            options.deleteUserProblem?.(user.id),
            options.accessPolicy?.deleteUserProblem(user.id),
          ])
          const problem = own ?? policy ?? (await options.giveUpOwnership?.(user.id))
          if (problem) throw new APIError('CONFLICT', { message: problem })
          await options.onAccountEvent?.({
            event: 'account.delete',
            userId: user.id,
            ip: requestIp(request),
          })
        },
        afterDelete: async (user) => {
          await options.onImageOwnerDeleted?.({ kind: 'user', id: user.id })
        },
      },
    },
    databaseHooks: {
      // Every name lands in the audit log and in front of other people: it
      // carries no controls or direction overrides, and has a length.
      user: {
        create: {
          // The one image a new account may bring is its GitHub or Google
          // avatar; any other is dropped rather than refused, so a sign-up
          // never fails over a photo.
          before: async (user, context) => {
            const problem = await options.accessPolicy?.signUpProblem(
              user.email,
              user.emailVerified === true,
            )
            if (problem) throw policyRefusal(context, problem)
            return {
              data: {
                ...user,
                name: cleanName(user.name ?? '').slice(0, MAX_PERSON_NAME),
                image:
                  typeof user.image === 'string' && isProviderImageUrl(user.image)
                    ? user.image
                    : null,
              },
            }
          },
        },
        update: {
          before: async (user) => {
            // No path changes an address (B10), better-auth's or a later one.
            if (user.email !== undefined) {
              throw new APIError('BAD_REQUEST', { message: "Email addresses can't be changed" })
            }
            // Providers' photos are URLs set at sign-up; an upload has its own route.
            refuseImageValue(user.image, 'photo', PHOTO_ROUTE)
            if (user.name === undefined) return { data: user }
            if (typeof user.name !== 'string') {
              throw new APIError('BAD_REQUEST', { message: 'A name is text' })
            }
            const name = cleanName(user.name)
            const problem = personNameProblem(name)
            if (problem) throw new APIError('BAD_REQUEST', { message: problem })
            return { data: { ...user, name } }
          },
        },
      },
      account: {
        create: {
          after: async (account, context) => {
            if (account.providerId !== 'github' && account.providerId !== 'google') return
            await options.onAccountEvent?.({
              event: 'account.method_connect',
              userId: account.userId,
              provider: account.providerId,
              ip: requestIp(context?.request),
            })
          },
        },
        // Only a disconnect: deleting the person removes their accounts too,
        // through the same delete, and that is recorded as the deletion.
        delete: {
          // Rule B: better-auth counts linked rows, but a provider the
          // instance turned off signs no one in — so the last way in that
          // still works stays, unless the email link does.
          before: async (account, context) => {
            if (context?.path !== '/unlink-account' || options.sendMagicLink) return
            const linked = await context.context.internalAdapter.findAccounts(account.userId)
            const providers = accountProvidersOf(options)
            const stays = linked.some(
              (other) =>
                other.id !== account.id &&
                (other.providerId === 'github' || other.providerId === 'google') &&
                providers[other.providerId],
            )
            if (!stays) throw new APIError('BAD_REQUEST', { message: ONLY_WAY_IN })
          },
          after: async (account, context) => {
            if (context?.path !== '/unlink-account') return
            if (account.providerId !== 'github' && account.providerId !== 'google') return
            await options.onAccountEvent?.({
              event: 'account.method_disconnect',
              userId: account.userId,
              provider: account.providerId,
              ip: requestIp(context.request),
            })
          },
        },
      },
      session: {
        create: {
          // Signing in with a passkey, or the code that turns the authenticator
          // on, is itself a second step just proved.
          before: async (session, context) => {
            // A sign-in, not the same person's session swapped: the instance
            // may no longer let this address in.
            if (
              options.accessPolicy &&
              context &&
              !SESSION_SWAP_PATHS.has(context.path ?? '') &&
              replacedSessions.get(context.context)?.userId !== session.userId
            ) {
              const user = await context.context.internalAdapter.findUserById(session.userId)
              const problem = user ? await options.accessPolicy.signInProblem(user) : null
              if (problem) throw policyRefusal(context, problem)
            }
            if (!context?.path) return
            // Turning the authenticator off, and setting a way to confirm up,
            // swap the session and prove nothing: the new one confirmed when
            // the old one did, no later.
            if (context.path === TURN_OFF_PATH || settingUp.has(context.context)) {
              const old = context.context.session?.session.id
              const row = old
                ? await context.context.adapter.findOne<{ confirmedAt?: string | null }>({
                    model: 'session',
                    where: [{ field: 'id', value: old }],
                  })
                : null
              return { data: { ...session, confirmedAt: row?.confirmedAt ?? null } }
            }
            if (!PROVING_PATHS.has(context.path)) return
            return { data: { ...session, confirmedAt: new Date().toISOString() } }
          },
          after: async (session, context) => {
            // Not a sign-in: the same person's session, swapped.
            if (context?.path && SESSION_SWAP_PATHS.has(context.path)) return
            // Nor is confirming with a passkey; someone else's passkey answering is a sign-in.
            const replaced =
              context?.path === PASSKEY_SIGN_IN ? replacedSessions.get(context.context) : undefined
            if (replaced?.userId === session.userId) return
            await Promise.all([
              options.onSessionCreated?.(session),
              options.accessPolicy?.signedIn(session.userId),
            ])
          },
        },
      },
    },
    // The address the app resolved under its trust policy, set on every
    // request in app.ts — never a forwarding header a client could choose.
    advanced: {
      ...(options.runInBackground && {
        backgroundTasks: { handler: options.runInBackground },
      }),
      ipAddress: {
        ipAddressHeaders: [CLIENT_IP_HEADER],
      },
      // Only to tell which of `hosts` a request came through.
      ...(options.hosts?.length && { trustedProxyHeaders: true }),
    },
    // better-auth's defaults already guard sign-in, sign-up and the
    // password/email-change paths (3 per 10s). Two need a tighter budget:
    // every magic-link request sends an email to whatever address it names,
    // and organization creation writes rows — both were 5/min under the
    // app-level limiter this replaced, and 18/min and 600/min without these.
    rateLimit: {
      enabled: options.rateLimit ?? true,
      ...(options.rateLimitStorage && { customStorage: options.rateLimitStorage }),
      customRules: {
        '/sign-in/magic-link': { window: 60, max: 5 },
        '/organization/create': { window: 60, max: 10 },
        '/passkey/verify-authentication': { window: 60, max: 10 },
      },
    },
    socialProviders: {
      ...(options.github && {
        github: {
          clientId: options.github.clientId,
          clientSecret: options.github.clientSecret,
        },
      }),
      ...(options.google && {
        google: {
          clientId: options.google.clientId,
          clientSecret: options.google.clientSecret,
        },
      }),
    },
  })
}

function oauthProviderPlugins(options: OAuthProviderOptions) {
  return [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource: options.resource,
      loginPage: options.loginPage,
      consentPage: options.consentPage,
      // Clients that predate client metadata documents register themselves.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // Desktop agents (Claude Code, Cursor) register a loopback redirect and
      // no application type: read them as native apps, not web ones.
      clientRegistrationDefaultApplicationType: 'infer',
      // Short access tokens; a refresh token lasts as long as a grant does,
      // and every request checks the grant itself, so none outlives it.
      accessTokenExpiresIn: AGENT_ACCESS_TOKEN_SECONDS,
      refreshTokenExpiresIn: AGENT_GRANT_LIFETIME_MS / 1000,
      // Registration is open to anyone: a few a minute per address.
      rateLimit: {
        register: { window: 60, max: 5 },
        authorize: { window: 60, max: 30 },
        token: { window: 60, max: 20 },
      },
      postLogin: {
        page: options.consentPage,
        shouldRedirect: () => false,
        // Consent is recorded under the grant this session just approved on
        // the consent page. Asked before that page too, where none waits yet:
        // then no earlier consent matches, so the page is shown again.
        consentReferenceId: async ({ session }) =>
          (await options.grantForSession(session.id))?.id ?? undefined,
      },
      // Every access token acts as a grant: one that names none is never
      // issued, and one whose grant was revoked or ran out is refused, so a
      // refresh token outlives its grant by nothing.
      customAccessTokenClaims: async ({ referenceId, user }) => {
        if (!referenceId) throw new APIError('FORBIDDEN', { message: NO_PENDING_GRANT })
        if (!user || !(await options.claimGrant(referenceId, user.id))) {
          throw new APIError('BAD_REQUEST', {
            error: 'invalid_grant',
            error_description: GRANT_ENDED,
          })
        }
        return { [GRANT_CLAIM]: referenceId }
      },
    }),
    ...(options.fetchClientMetadata
      ? [
          cimd({
            fetchClientMetadataResource: options.fetchClientMetadata,
            metadataProfile: 'mcp-2026-07-28',
          }),
        ]
      : []),
  ]
}

export type Auth = ReturnType<typeof createAuth>

/** Which ways in these options turn on, as Your account lists them. */
export function accountProvidersOf(
  options: Pick<AuthOptions, 'github' | 'google' | 'sendMagicLink'>,
): AccountProviders {
  return {
    github: Boolean(options.github),
    google: Boolean(options.google),
    emailLink: Boolean(options.sendMagicLink),
  }
}

/** Sign-in links one caller may have mailed to one email address within `SIGN_IN_LINKS_WINDOW_MS`. */
export const SIGN_IN_LINKS_PER_ADDRESS = 3
export const SIGN_IN_LINKS_WINDOW_MS = 10 * 60_000
/** Sign-in links one email address is mailed in an hour, whoever asks and from where. */
export const SIGN_IN_LINKS_PER_ADDRESS_HOURLY = 30

/**
 * The inbox an email address reaches, for the sign-in link counts and nothing else: lowercased, without
 * a `+tag`, and without the dots Gmail ignores. `a.ma+1@gmail.com` and `ama@gmail.com` are one inbox,
 * and would otherwise each have a count of their own. Accounts are never matched this way:
 * `ama+billing@acme.com` stays an account of its own, and its mail goes to the address as given.
 */
export function inboxOf(email: string): string {
  const address = email.trim().toLowerCase()
  const at = address.lastIndexOf('@')
  if (at < 1) return address
  const domain = address.slice(at + 1)
  let local = address.slice(0, at).split('+')[0]!
  if (domain === 'gmail.com' || domain === 'googlemail.com') local = local.replaceAll('.', '')
  return `${local}@${domain}`
}

/**
 * Says whether one more sign-in link may be mailed to an email address. The request's own limit counts
 * the caller, so anyone could have links mailed to any address as often as they changed theirs. Two
 * counts of the inbox mailed stop that:
 * - by caller, a few in ten minutes: one caller cannot use up what the inbox's owner needs to sign in
 *   (a link lasts minutes, so an owner who is refused one is locked out);
 * - in all, a larger number an hour: many callers together cannot flood one inbox.
 * In memory and, where there is one, in the count every copy of the app shares. Past either nothing is
 * sent and nothing is said to the caller, like every other reason not to mail; `onWithheld` hears of it.
 */
export function signInLinkGate(
  shared?: SharedLimit,
  onWithheld?: (inbox: string) => void,
  sharedInbox?: SharedLimit,
) {
  const byCaller = createBudget({
    windowMs: SIGN_IN_LINKS_WINDOW_MS,
    max: SIGN_IN_LINKS_PER_ADDRESS,
  })
  const inAll = createBudget({ windowMs: 60 * 60_000, max: SIGN_IN_LINKS_PER_ADDRESS_HOURLY })
  return async (email: string, caller: string | null, now = Date.now()): Promise<boolean> => {
    const inbox = inboxOf(email)
    const asked = `${inbox}|${caller ?? ''}`
    // The caller's own count first: one past it spends nothing of the inbox's.
    const may =
      byCaller.take(asked, 1, now) &&
      inAll.take(inbox, 1, now) &&
      (shared ? await shared.take(`link:${asked}`) : true) &&
      (sharedInbox ? await sharedInbox.take(`inbox:${inbox}`) : true)
    if (!may) onWithheld?.(inbox)
    return may
  }
}
