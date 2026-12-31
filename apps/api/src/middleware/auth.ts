import { createMiddleware } from 'hono/factory'
import type { Context } from 'hono'
import { parseKeyPermissions, presetPermissions } from '@awaitstep/ir'
import type { WorkflowCustomNodeReach } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import type { Auth } from '../auth/config.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import { headersForAuth } from '../lib/client-ip.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import { parseOrgRole } from '../lib/org-role.js'
import { AGENTS_SWITCHED_OFF, featureOff } from '../lib/feature-switches.js'

const log = createLogger('auth')

/** Who an entry lets in: people with a session, access keys, or both. */
export type AcceptedAuth = 'both' | 'sessions' | 'keys'

export const KEYS_NOT_ACCEPTED = 'Access keys are not accepted here'

/**
 * How far behind a key's "last used" may run. Every keyed request used to
 * write it; a key in steady use now writes once in this long.
 */
export const KEY_USE_NOTED_EVERY_MS = 5 * 60_000
export const KEY_REQUIRED = 'Use an access key'

export function createAuthMiddleware(
  auth: Auth,
  accepts: AcceptedAuth = 'both',
  /** A request let in already, asked about again: no sign of use is left. */
  options: { recheck?: boolean } = {},
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    // The Assistant's own in-process call: it acts as the person it answers.
    if (c.get('assistant')) return assistantAuth(c, next)

    // Try bearer token (access key) auth first
    const authHeader = c.req.header('Authorization')
    if (authHeader?.startsWith('Bearer ')) {
      // Before the key is looked up: this entry says nothing about any key. An
      // agent app's own tools are let past: people sign the app in here, and
      // the MCP endpoint is the one way in with its token.
      if (accepts === 'sessions' && !c.get('agentToolCall'))
        return c.json({ error: KEYS_NOT_ACCEPTED }, 401)
      const token = authHeader.slice(7)
      const db = c.get('db')
      // An agent app's access token acts as the grant it names: a key row
      // with no secret, judged from here on like any key. Keys are `ask_…`.
      const oauthTokens = token.startsWith('ask_') ? undefined : c.get('oauthTokens')
      let apiKey: Awaited<ReturnType<typeof db.getApiKeyAuthByHash>>
      if (oauthTokens) {
        if (featureOff(c, 'agents')) return c.json({ error: AGENTS_SWITCHED_OFF }, 401)
        const grant = await oauthTokens(c.req.raw)
        if (!grant) return c.json({ error: 'Invalid access token' }, 401)
        apiKey = await db.getApiKeyAuthByOAuthGrant(grant.grantId, grant.clientId)
        if (!apiKey) return c.json({ error: 'This app’s access was revoked' }, 401)
      } else {
        // One read resolves the key and its organization: a project key's
        // organization comes off its project, an org key carries its own.
        apiKey = await db.getApiKeyAuthByHash(await hashApiKey(token))
      }

      if (!apiKey) {
        return c.json({ error: 'Invalid access key' }, 401)
      }

      if (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date()) {
        return c.json({ error: 'Access key expired' }, 401)
      }

      // The grid the key was minted with (B3); a row that is not one grants nothing.
      const permissions = parseKeyPermissions(apiKey.permissions)
      if (!permissions) {
        return c.json({ error: 'Invalid access key permissions' }, 401)
      }

      if (!apiKey.organizationId) {
        // A malformed row: every key carries its organization.
        return c.json({ error: 'Access key organization not found' }, 401)
      }

      // A key is the creator's standing in the organization, lent out: when
      // the creator leaves, every key they minted stops working.
      if (!apiKey.createdByIsMember) {
        return c.json(
          { error: 'Access key creator is no longer a member of the organization' },
          401,
        )
      }

      // A key minted by another key lives no longer than it: revoking a
      // leaked organization key takes everything it minted with it.
      if (!apiKey.parentKeyLive) {
        return c.json(
          { error: 'The access key that created this key has been revoked or expired' },
          401,
        )
      }

      // The key acts with its creator's standing. The scope set `getAuthByHash`
      // returns is already cut to the places the creator can STILL open; a
      // scoped key whose creator can open none of them reaches nothing — not
      // even the org-level reads it held through its cells — so it is refused
      // whole here. The addressed place is matched against the set, and
      // re-resolved with the creator's roles, per request by the scope
      // middleware (requireProject / requireWorkspace).
      if (apiKey.level === 'project' && apiKey.projectScopes.length === 0) {
        return c.json({ error: 'The access key’s creator can no longer access this project' }, 401)
      }
      if (apiKey.level === 'workspace' && apiKey.workspaceScopes.length === 0) {
        return c.json(
          { error: 'The access key’s creator can no longer access this workspace' },
          401,
        )
      }

      const creatorOrgRole = parseOrgRole(apiKey.createdByRole)

      c.set('userId', apiKey.createdBy)
      c.set('organizationId', apiKey.organizationId)
      // What the key may manage is what its creator may: the role is read in
      // the same statement as the membership above; the scope middleware
      // resolves the project and workspace roles from the same creator.
      c.set('orgRole', creatorOrgRole)
      c.set('projectRole', null)
      c.set('workspaceRole', null)
      c.set('user', null)
      c.set('session', null)
      c.set('apiKey', {
        id: apiKey.id,
        source: apiKey.source,
        name: apiKey.name,
        display: `${apiKey.keyPrefix}…${apiKey.keySuffix ?? ''}`,
        level: apiKey.level,
        permissions,
        projectScopes: apiKey.projectScopes,
        workspaceScopes: apiKey.workspaceScopes,
        keyProjectId: apiKey.keyProjectId,
        expiresAt: apiKey.expiresAt,
      })

      // A use is noted once a window, not once a request: the time just read
      // says whether this request owes the write at all.
      const now = Date.now()
      const noted = new Date(now - KEY_USE_NOTED_EVERY_MS).toISOString()
      if (!options.recheck && (apiKey.lastUsedAt === null || apiKey.lastUsedAt < noted)) {
        const write = db
          .updateApiKeyLastUsed(apiKey.id, new Date(now).toISOString(), noted)
          .catch((err) => {
            log.error('Failed to update access key lastUsedAt', {
              apiKeyId: apiKey.id,
              ...errorForLog(err),
            })
          })
        // Held past the response where the runtime would otherwise cut it off (a Worker).
        c.get('runInBackground')?.(write)
      }

      return next()
    }

    if (accepts === 'keys') return c.json({ error: KEY_REQUIRED }, 401)

    // Fall back to session cookie auth
    const session = await auth.api.getSession({
      headers: headersForAuth(c.req.raw.headers, c.get('clientIp')),
      ...(options.recheck && { query: { disableRefresh: true } }),
    })

    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    c.set('user', session.user)
    c.set('session', session.session)
    c.set('userId', session.user.id)
    // The scope middleware sets the roles once it has resolved which place.
    c.set('orgRole', null)
    c.set('projectRole', null)
    c.set('workspaceRole', null)
    c.set('apiKey', null)

    await next()
  })
}

/**
 * A call the Assistant makes for a person: in one project, held to the routes
 * a key may use and to the person's own roles, which the scope middleware
 * reads as for any key. Someone removed from the organization meanwhile is
 * refused from their next call on. A pressed “Install” reaches the organization
 * instead, and only what installs a node: no call the model makes carries it.
 */
const assistantAuth = createMiddleware<AppEnv>(async (c, next) => {
  const { userId, organizationId, projectId, installs } = c.get('assistant')!
  const organization = await c.get('db').getOrganizationIfMember(userId, { id: organizationId })
  if (!organization) return c.json({ error: 'Unauthorized' }, 401)
  c.set('userId', userId)
  c.set('organizationId', organizationId)
  c.set('orgRole', parseOrgRole(organization.role))
  c.set('projectRole', null)
  c.set('workspaceRole', null)
  c.set('user', null)
  c.set('session', null)
  c.set('apiKey', {
    id: `assistant:${userId}`,
    source: 'assistant',
    name: 'Assistant',
    display: 'Assistant',
    ...(installs
      ? { level: 'organization', permissions: { resources: ['write'] }, projectScopes: [] }
      : {
          level: 'project',
          permissions: presetPermissions('project', 'full'),
          projectScopes: [projectId],
        }),
    workspaceScopes: [],
    keyProjectId: null,
    expiresAt: null,
  })
  return next()
})

/** Whether the caller is a person (a session), not a key. */
export function isSession(c: Context<AppEnv>): boolean {
  return c.get('apiKey') === null
}

/** The calling key's level — `null` for a session. */
export function apiKeyLevel(c: Context<AppEnv>): 'organization' | 'project' | 'workspace' | null {
  return c.get('apiKey')?.level ?? null
}

/**
 * Whose Library items the caller reaches from a workflow: a workspace key
 * only its workspace's own (L1's rule for every Library route); a member or
 * a project key the workflow's workspace and the project.
 */
export function libraryReachOf(c: Context<AppEnv>): WorkflowCustomNodeReach {
  return apiKeyLevel(c) === 'workspace' ? 'workspace-only' : 'workspace-and-project'
}

/** The live project ids a project-level key reaches; empty for a session or the other levels. */
export function apiKeyProjectScopes(c: Context<AppEnv>): string[] {
  const key = c.get('apiKey')
  return key?.level === 'project' ? key.projectScopes : []
}

/** The live workspace ids a workspace-level key reaches; empty for a session or the other levels. */
export function apiKeyWorkspaceScopes(c: Context<AppEnv>): string[] {
  const key = c.get('apiKey')
  return key?.level === 'workspace' ? key.workspaceScopes : []
}

/** The sole project of a single-project key, for the "name none, default to it" convenience; null otherwise. */
export function apiKeySoleProject(c: Context<AppEnv>): string | null {
  const scopes = apiKeyProjectScopes(c)
  return scopes.length === 1 ? scopes[0]! : null
}

/** The sole workspace of a single-workspace key; null otherwise. */
export function apiKeySoleWorkspace(c: Context<AppEnv>): string | null {
  const scopes = apiKeyWorkspaceScopes(c)
  return scopes.length === 1 ? scopes[0]! : null
}

/** A workspace-level key's owning project; null for a session or the other levels. */
export function apiKeyProjectHome(c: Context<AppEnv>): string | null {
  const key = c.get('apiKey')
  return key?.level === 'workspace' ? key.keyProjectId : null
}

export const requireSessionAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!isSession(c)) {
    return c.json({ error: 'This endpoint requires session authentication' }, 403)
  }
  return next()
})
