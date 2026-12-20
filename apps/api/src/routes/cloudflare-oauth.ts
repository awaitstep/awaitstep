import { Hono, type Context } from 'hono'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import {
  authorizationUrl,
  CloudflareOAuthError,
  createOAuthState,
  createPkcePair,
  exchangeAuthorizationCode,
  listAuthorizedAccounts,
  type CloudflareOAuthTokens,
  revokeToken,
} from '@awaitstep/provider-cloudflare'
import type { Connection } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import {
  CLOUDFLARE_OAUTH_PROVIDER,
  type CloudflareOAuthRuntime,
} from '../lib/cloudflare-oauth-config.js'
import { parseOrgRole } from '../lib/org-role.js'
import { zValidator } from '../lib/validation.js'
import { createLogger } from '../lib/logger.js'
import { recordAudit } from '../lib/audit.js'
import { parseCredentials } from '../lib/connection-token.js'
import { noticeGroup } from '../lib/notify.js'
import { accountMove, authKindOf, MANAGED_CONNECTION, storable } from '../lib/connection-fields.js'
import { featureOff, requireFeature } from '../lib/feature-switches.js'
import { isInstanceOperated } from '../lib/provider-registry.js'
import { DEFAULT_OAUTH_RETURN_PATH, oauthReturnUrl } from '../lib/oauth-return-path.js'
import { orgCapabilities, projectCapabilities, resolveRoles, UNLOCKED_PROJECT } from '@awaitstep/ir'

const log = createLogger('cloudflare-oauth')

/** How long a pending authorization may sit before the callback refuses it. */
const STATE_TTL_MS = 10 * 60_000
/** A small ceiling so a loop of starts cannot grow the map without bound. */
const MAX_PENDING = 500
const MAX_PENDING_PER_USER = 5
const MAX_PENDING_PER_ORG = 50

interface PendingAuthorization {
  orgId: string
  orgSlug: string
  userId: string
  codeVerifier: string
  /** Set when the flow re-authorizes an existing OAuth connection in place. */
  connectionId?: string
  /** Set when the account is the project's own (or becomes a workspace's default). */
  projectId?: string
  projectSlug?: string
  workspaceId?: string
  createdAt: number
}

const slug = z.string().min(1)

/** Where the account goes: the organization, or a project (and its workspace), and a reconnect. */
const startSchema = z.object({
  org: slug,
  project: slug.optional(),
  workspace: slug.optional(),
  workspaceId: slug.optional(),
  connection: slug.optional(),
})

interface Options {
  config: CloudflareOAuthRuntime
  /** The web app's origin, where the callback sends the browser back. */
  webUrl: string
  /** The page below `webUrl` it lands on, checked by `checkOAuthReturnPath`; Connections by default. */
  returnPath?: string
}

/**
 * Whether this deployment can start an OAuth connection, for the page to
 * choose between "Connect with Cloudflare" and the API-token dialog. Always
 * mounted; the start/callback routes only exist when a client is configured.
 * An instance that connects no accounts of its own answers false here too.
 */
export function createCloudflareOAuthStatusRoutes(config?: CloudflareOAuthRuntime) {
  const routes = new Hono<AppEnv>()
  routes.get('/status', (c) =>
    c.json({ enabled: Boolean(config) && !featureOff(c, 'connections.ownAccounts') }),
  )
  return routes
}

/**
 * The Cloudflare OAuth connection flow: a `start` that sends the browser to
 * authorize, and a `callback` that exchanges the code. A callback with no
 * connection in its state creates one; with a connection it re-authorizes
 * that row in place, so reconnecting never leaves a duplicate.
 */
export function createCloudflareOAuthRoutes(options: Options) {
  const pending = new Map<string, PendingAuthorization>()

  const prune = () => {
    const cutoff = Date.now() - STATE_TTL_MS
    for (const [state, entry] of pending) {
      if (entry.createdAt < cutoff) pending.delete(state)
    }
  }

  const resultUrl = (
    orgSlug: string,
    params: Record<string, string>,
    projectSlug?: string,
  ): string =>
    oauthReturnUrl(
      options.webUrl,
      options.returnPath ?? DEFAULT_OAUTH_RETURN_PATH,
      { org: orgSlug, project: projectSlug },
      params,
    )

  // The replaced authorization is withdrawn so the person's Cloudflare
  // profile doesn't keep a dead grant. A failure is logged, never fatal.
  const revokePrevious = async (
    before: { credentials: string } | null,
    nextRefresh: string | undefined,
  ) => {
    const previous = before ? parseCredentials(before.credentials).refreshToken : undefined
    if (!previous || previous === nextRefresh) return
    await revokeToken(options.config, previous, 'refresh_token').catch((error: unknown) => {
      log.warn('Cloudflare OAuth old grant revoke failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  /**
   * Writes a fresh grant onto the connection the sign-in began from, only
   * while it is still the row read just now: one that is gone, is another
   * account's, or changed meanwhile (its token replaced, another reconnect)
   * takes nothing, so the grant revoked afterwards is the one this replaced.
   * The old token's warnings go in the same unit.
   */
  const reconnect = async (
    c: Context<AppEnv>,
    entry: PendingAuthorization,
    before: Connection | null,
    accountId: string,
    grant: { credentials: { refreshToken?: string }; checkedAt: string; ownedBy?: string },
  ) => {
    if (!before || before.organizationId !== entry.orgId) {
      throw new Error('The connection is no longer there')
    }
    // As a pasted token: another account is refused, and one that can't be compared with what is stored
    // (credentials saved under another key, no account kept beside them) only while nothing is deployed.
    const move = accountMove(before, { accountId })
    if (move === 'other') throw new Error('A different Cloudflare account was authorized')
    const updated = await c.get('db').updateConnection(before.id, {
      organizationId: entry.orgId,
      ...(grant.ownedBy && { ownedBy: grant.ownedBy }),
      ...storable(before.provider, grant.credentials),
      // The row carries no expiry: the access token's hour is in the credentials
      // and renewed on read; putting it on the row would fire the expiry notice.
      token: { status: 'active', expiresAt: null, checkedAt: grant.checkedAt },
      expectedUpdatedAt: before.updatedAt,
      clearNotices: noticeGroup.connectionTokens(before.id),
      unlessDeployed: move !== 'same',
    })
    if (!updated) {
      throw new Error(
        move === 'unknown'
          ? 'The account it was deployed with can’t be told, and it is still deployed'
          : 'The connection changed while signing in',
      )
    }
    await revokePrevious(before, grant.credentials.refreshToken)
    return updated
  }

  // A grant exchanged but not stored is withdrawn at once: otherwise the
  // person's Cloudflare account keeps an authorization nothing here can revoke.
  const revokeIssued = async (tokens: CloudflareOAuthTokens | undefined) => {
    if (!tokens) return
    const token = tokens.refreshToken ?? tokens.accessToken
    await revokeToken(
      options.config,
      token,
      tokens.refreshToken ? 'refresh_token' : 'access_token',
    ).catch((error: unknown) => {
      log.warn('Cloudflare OAuth issued-grant revoke failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  /**
   * The start checked manageSettings once. Re-check at callback: a person
   * removed or demoted in the ten minutes between still holds a valid state,
   * and must not be able to bind an account after losing the right to.
   */
  const stillAllowed = async (c: Context<AppEnv>, entry: PendingAuthorization) => {
    if (entry.projectId) {
      const found = await c
        .get('db')
        .getProjectIfMember(
          c.get('userId'),
          { id: entry.projectId },
          entry.workspaceId ? { id: entry.workspaceId } : undefined,
        )
      if (!found || found.project.organizationId !== entry.orgId) return false
      const roles = resolveRoles({
        orgRole: found.orgRole ? parseOrgRole(found.orgRole) : null,
        projectGrant: found.projectGrant,
        workspaceGrant: found.workspaceGrant,
      })
      return projectCapabilities(roles.projectRole, UNLOCKED_PROJECT, roles.orgRole).manageSettings
        .allowed
    }
    const org = await c.get('db').getOrganizationIfMember(c.get('userId'), { id: entry.orgId })
    return Boolean(org && orgCapabilities(parseOrgRole(org.role)).manageSettings.allowed)
  }

  const errorPage = (message: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Authorization failed</title>
<style>body{font:15px/1.5 ui-sans-serif,system-ui,sans-serif;max-width:520px;margin:64px auto;padding:0 20px;color:#1c1f24}</style>
</head><body><h1>Authorization failed</h1><p>${message}</p>
<p>Close this tab and try again from where you connected the account in AwaitStep.</p></body></html>`

  const routes = new Hono<AppEnv>()

  // A POST, not a link: starting records a pending authorization, and a
  // cross-site page must not be able to make one with the user's session.
  // The page sends it, then sends the browser to the `url` it gets back.
  // An instance that connects no accounts of its own refuses every start.
  routes.use('/start', requireFeature('connections.ownAccounts'))
  routes.post('/start', zValidator('json', startSchema), async (c) => {
    const {
      org: orgSlug,
      project: projectSlugParam,
      workspace: workspaceSlugParam,
      workspaceId: workspaceIdParam,
      connection: connectionId,
    } = c.req.valid('json')
    if ((workspaceSlugParam || workspaceIdParam) && !projectSlugParam) {
      return c.json({ error: 'A workspace connection also names its project' }, 400)
    }

    // An organization account is the org admins'; a project account (or a
    // workspace's default) is the project's admins'. The page only draws the
    // button for them, and the URL must not be the way around it. A project
    // start resolves the org through the project read, not a second read.
    let orgId: string
    let project: { id: string; slug: string } | undefined
    let workspaceId: string | undefined
    if (projectSlugParam) {
      const found = await c
        .get('db')
        .getProjectIfMember(
          c.get('userId'),
          { org: orgSlug, slug: projectSlugParam },
          workspaceIdParam
            ? { id: workspaceIdParam }
            : workspaceSlugParam
              ? { slug: workspaceSlugParam }
              : undefined,
        )
      if (!found) return c.json({ error: 'Not found' }, 404)
      const roles = resolveRoles({
        orgRole: found.orgRole ? parseOrgRole(found.orgRole) : null,
        projectGrant: found.projectGrant,
        workspaceGrant: found.workspaceGrant,
      })
      const can = projectCapabilities(
        roles.projectRole,
        UNLOCKED_PROJECT,
        roles.orgRole,
      ).manageSettings
      if (!can.allowed) return c.json({ error: can.reason ?? 'Forbidden' }, 403)
      orgId = found.project.organizationId
      project = { id: found.project.id, slug: found.project.slug }
      workspaceId = found.workspace?.id
    } else {
      const org = await c.get('db').getOrganizationIfMember(c.get('userId'), { slug: orgSlug })
      if (!org) return c.json({ error: 'Not found' }, 404)
      const can = orgCapabilities(parseOrgRole(org.role)).manageSettings
      if (!can.allowed) return c.json({ error: can.reason ?? 'Forbidden' }, 403)
      orgId = org.id
    }

    // Reconnecting names the row to update, never a second row. An org page
    // reconnects an organization account, a project page its own; an API
    // token is replaced through its own dialog.
    let reconnect: string | undefined
    if (connectionId) {
      const existing = await c.get('db').getProviderConnectionById(connectionId, orgId)
      const rightPlace = project ? existing?.projectId === project.id : existing?.projectId === null
      if (!existing || !rightPlace) {
        return c.json({ error: 'Not found' }, 404)
      }
      if (isInstanceOperated(existing.provider)) {
        return c.json({ error: MANAGED_CONNECTION }, 403)
      }
      // Only a Cloudflare connection is reconnected here: the callback writes
      // Cloudflare credentials onto the row and withdraws its old grant at
      // Cloudflare, which another provider's row and token are not for.
      if (existing.provider !== CLOUDFLARE_OAUTH_PROVIDER) {
        return c.json({ error: 'Not found' }, 404)
      }
      if (authKindOf(existing.credentials) !== 'oauth') {
        return c.json(
          { error: 'That connection uses an API token. Replace the token instead.' },
          400,
        )
      }
      reconnect = existing.id
    }

    prune()
    const mine = [...pending.values()].filter((entry) => entry.userId === c.get('userId')).length
    const forOrg = [...pending.values()].filter((entry) => entry.orgId === orgId).length
    if (
      pending.size >= MAX_PENDING ||
      mine >= MAX_PENDING_PER_USER ||
      forOrg >= MAX_PENDING_PER_ORG
    ) {
      return c.json({ error: 'Too many authorizations are pending. Try again in a minute.' }, 429)
    }

    const state = createOAuthState()
    const pkce = await createPkcePair()
    pending.set(state, {
      orgId,
      orgSlug,
      userId: c.get('userId'),
      codeVerifier: pkce.verifier,
      ...(reconnect && { connectionId: reconnect }),
      ...(project && { projectId: project.id, projectSlug: project.slug }),
      ...(workspaceId && { workspaceId }),
      createdAt: Date.now(),
    })
    log.info('Cloudflare OAuth start', { org: orgSlug, stub: options.config.stub })
    return c.json({
      // A stored connection needs a refresh token, which `offline_access`
      // asks for. The stub keeps no token and the stub client has no refresh
      // grant, so it is requested only for a real client.
      url: authorizationUrl(options.config, {
        state,
        codeChallenge: pkce.challenge,
        offlineAccess: !options.config.stub,
      }),
    })
  })

  routes.get('/callback', async (c) => {
    // A flow started before the switch was turned off must not land a
    // connection after it: checked before the state, so every callback refuses.
    if (featureOff(c, 'connections.ownAccounts')) {
      return c.html(errorPage('Connecting a Cloudflare account is turned off on this server.'), 403)
    }
    const state = c.req.query('state')
    const entry = state ? pending.get(state) : undefined
    if (!state || !entry) {
      return c.html(
        errorPage(
          'This authorization link expired. Start again from where you connected the account.',
        ),
        400,
      )
    }
    pending.delete(state)

    if (Date.now() - entry.createdAt > STATE_TTL_MS) {
      return c.html(
        errorPage(
          'This authorization took too long. Start again from where you connected the account.',
        ),
        400,
      )
    }
    if (entry.userId !== c.get('userId')) {
      return c.html(
        errorPage('This authorization belongs to a different session. Start again.'),
        400,
      )
    }

    const refusal = c.req.query('error')
    if (refusal) {
      const description = c.req.query('error_description') ?? refusal
      log.info('Cloudflare OAuth refused', {
        org: entry.orgSlug,
        reason: refusal,
        description,
      })
      // Only the user declining is a cancellation. `invalid_scope` and the
      // rest are configuration refusals, and saying "cancelled" hides that.
      const outcome = refusal === 'access_denied' ? 'denied' : 'error'
      return c.redirect(
        resultUrl(entry.orgSlug, { oauth: outcome, reason: refusal }, entry.projectSlug),
        302,
      )
    }

    const code = c.req.query('code')
    if (!code) {
      return c.redirect(
        resultUrl(entry.orgSlug, { oauth: 'error', reason: 'code' }, entry.projectSlug),
        302,
      )
    }

    if (!(await stillAllowed(c, entry))) {
      log.warn('Cloudflare OAuth refused: no longer allowed', { org: entry.orgSlug })
      return c.redirect(
        resultUrl(entry.orgSlug, { oauth: 'error', reason: 'forbidden' }, entry.projectSlug),
        302,
      )
    }

    let tokens: CloudflareOAuthTokens | undefined
    try {
      tokens = await exchangeAuthorizationCode(options.config, {
        code,
        codeVerifier: entry.codeVerifier,
      })
      const accounts = await listAuthorizedAccounts(options.config, tokens.accessToken)
      if (accounts.length === 0) {
        log.warn('Cloudflare OAuth reached no accounts', {
          org: entry.orgSlug,
          stub: options.config.stub,
        })
        await revokeIssued(tokens)
        return c.redirect(
          resultUrl(entry.orgSlug, { oauth: 'error', reason: 'no_accounts' }, entry.projectSlug),
          302,
        )
      }
      if (accounts.length > 1) {
        // One account per connection: taking the first would bind a grant
        // covering accounts the person may not have meant to share.
        log.warn('Cloudflare OAuth grant covers several accounts', { org: entry.orgSlug })
        await revokeIssued(tokens)
        return c.redirect(
          resultUrl(
            entry.orgSlug,
            { oauth: 'error', reason: 'multiple_accounts' },
            entry.projectSlug,
          ),
          302,
        )
      }
      const account = accounts[0]!
      // The audit row and the connection both belong to the org the start
      // named; `/oauth` carries no `?org=`, so set it here.
      c.set('organizationId', entry.orgId)
      log.info('Cloudflare OAuth authorized', {
        org: entry.orgSlug,
        account: account.name,
        stub: options.config.stub,
        expiresIn: tokens.expiresIn,
        refreshToken: tokens.refreshToken !== null,
      })

      // The stub's tokens mean nothing to Cloudflare, so a connection made
      // from them would be a row deploy and the health check could only fail
      // on. A real grant is stored.
      let connected = false
      if (!options.config.stub) {
        const checkedAt = new Date().toISOString()
        const ttl = tokens.expiresIn > 0 ? tokens.expiresIn : 3600
        const expiresAt = new Date(Date.now() + ttl * 1000).toISOString()
        const credentials = {
          authKind: 'oauth',
          accountId: account.id,
          apiToken: tokens.accessToken,
          ...(tokens.refreshToken && { refreshToken: tokens.refreshToken }),
          ...(expiresAt && { expiresAt }),
          // OAuth says the granted scope equals the requested one when the
          // response omits it. Store that rather than leaving the card unable
          // to tell whether a deploy scope is missing.
          scopes: tokens.scope || options.config.scopes.join(' '),
        }
        // Whether the grant reached a row: one that did not is withdrawn below.
        let stored = false
        try {
          if (entry.projectId) {
            if (entry.connectionId) {
              // The project's own account, read again in its place: the row
              // the sign-in began from may be gone or replaced since.
              const before = await c
                .get('db')
                .getProjectOwnedConnection(entry.connectionId, entry.projectId)
              const updated = await reconnect(c, entry, before, account.id, {
                credentials,
                checkedAt,
                ownedBy: entry.projectId,
              })
              stored = true
              await recordAudit(c, {
                event: 'connection.update',
                facts: { name: updated.name, change: 'Reconnected with OAuth' },
                projectId: entry.projectId,
              })
              if (entry.workspaceId) {
                const change = await c.get('db').setWorkspaceConnection({
                  projectId: entry.projectId,
                  workspaceId: entry.workspaceId,
                  connectionId: entry.connectionId,
                  setBy: entry.userId,
                })
                if (change.connectionName === null) {
                  throw new Error('The workspace did not take the connection')
                }
                if (change.changed) {
                  await recordAudit(c, {
                    event: 'workspace_connection.set',
                    facts: {
                      name: change.workspaceName ?? 'Workspace',
                      change: `Deploys to ${change.connectionName}`,
                    },
                    projectId: entry.projectId,
                  })
                }
              }
            } else {
              // The account and, from Workspace Settings, the workspace's pick
              // of it are one unit: either both are saved or neither is.
              const created = await c.get('db').createProjectConnection({
                id: nanoid(),
                projectId: entry.projectId,
                organizationId: entry.orgId,
                createdBy: entry.userId,
                provider: CLOUDFLARE_OAUTH_PROVIDER,
                name: account.name,
                ...storable(CLOUDFLARE_OAUTH_PROVIDER, credentials),
                // The row carries no expiry: the access token's hour is in the credentials
                // and renewed on read; putting it on the row would fire the expiry notice.
                token: { status: 'active', expiresAt: null, checkedAt },
                // A workspace-scoped connect makes the account that
                // workspace's default; it does not change the project's.
                makeDefault: !entry.workspaceId,
                ...(entry.workspaceId && {
                  forWorkspace: { workspaceId: entry.workspaceId, setBy: entry.userId },
                }),
              })
              if (!created) {
                throw new Error(
                  entry.workspaceId
                    ? 'The project or the workspace did not take the connection'
                    : 'The project did not take the connection',
                )
              }
              stored = true
              await recordAudit(c, {
                event: 'project_connection.create',
                facts: { name: account.name, summary: 'This project only' },
                projectId: entry.projectId,
              })
              if (entry.workspaceId) {
                await recordAudit(c, {
                  event: 'workspace_connection.set',
                  facts: {
                    name: created.workspaceName ?? 'Workspace',
                    change: `Deploys to ${account.name}`,
                  },
                  projectId: entry.projectId,
                })
              }
            }
            connected = true
          } else if (entry.connectionId) {
            const before = await c
              .get('db')
              .getProviderConnectionById(entry.connectionId, entry.orgId)
            // An organization account: never a project's own, whatever the id now names.
            const updated = await reconnect(
              c,
              entry,
              before?.projectId === null ? before : null,
              account.id,
              { credentials, checkedAt },
            )
            stored = true
            connected = true
            await recordAudit(c, {
              event: 'connection.update',
              facts: { name: updated.name, change: 'Reconnected with OAuth' },
            })
          } else {
            const created = await c.get('db').createConnection({
              id: nanoid(),
              organizationId: entry.orgId,
              createdBy: entry.userId,
              provider: CLOUDFLARE_OAUTH_PROVIDER,
              ...storable(CLOUDFLARE_OAUTH_PROVIDER, credentials),
              name: account.name,
              allProjects: true,
              projectIds: [],
              // The row carries no expiry: the access token's hour is in the credentials
              // and renewed on read; putting it on the row would fire the expiry notice.
              token: { status: 'active', expiresAt: null, checkedAt },
              visibleTo: { userId: entry.userId },
            })
            if (!created) throw new Error('The organization did not take the connection')
            stored = true
            connected = true
            await recordAudit(c, {
              event: 'connection.create',
              facts: { name: account.name, provider: CLOUDFLARE_OAUTH_PROVIDER },
            })
          }
        } catch (error) {
          log.warn('Cloudflare OAuth connection could not be saved', {
            org: entry.orgSlug,
            account: account.name,
            error: error instanceof Error ? error.message : String(error),
          })
          // Nothing holds the grant: it must not stay authorized at Cloudflare.
          if (!stored) await revokeIssued(tokens)
          return c.redirect(
            resultUrl(entry.orgSlug, { oauth: 'error', reason: 'save' }, entry.projectSlug),
            302,
          )
        }
      }

      return c.redirect(
        resultUrl(
          entry.orgSlug,
          {
            oauth: 'ok',
            account: account.name,
            ...(connected && { connected: '1' }),
          },
          entry.projectSlug,
        ),
        302,
      )
    } catch (error) {
      await revokeIssued(tokens)
      log.warn('Cloudflare OAuth exchange failed', {
        org: entry.orgSlug,
        stub: options.config.stub,
        code: error instanceof CloudflareOAuthError ? error.code : undefined,
        error: error instanceof Error ? error.message : String(error),
      })
      return c.redirect(
        resultUrl(entry.orgSlug, { oauth: 'error', reason: 'exchange' }, entry.projectSlug),
        302,
      )
    }
  })

  return routes
}
