import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import {
  STILL_DEPLOYED_REASONS,
  type ConnectionAccount,
  type ConnectionSummary,
} from '@awaitstep/ir'
import type {
  ConnectionAccountRow,
  ConnectionListOptions,
  ConnectionListRow,
  ConnectionTokenCheck,
} from '@awaitstep/db'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import type { AppEnv } from '../types.js'
import {
  apiKeyLevel,
  apiKeyProjectHome,
  apiKeyProjectScopes,
  isSession,
} from '../middleware/auth.js'
import { recordAudit } from '../lib/audit.js'
import { CHANGED_MEANWHILE } from '../lib/locks.js'
import { noticeGroup } from '../lib/notify.js'
import {
  checkCredentialsGated,
  providerNamed,
  readCredentials,
  UNREADABLE_NEEDS_ACCOUNT,
} from '../lib/connection-token.js'
import {
  acceptsConnections,
  instanceOperatedProviders,
  isInstanceOperated,
} from '../lib/provider-registry.js'
import {
  authKindOf,
  canDeployNow,
  credentialError,
  MANAGED_CONNECTION,
  managedMark,
  accountMove,
  parseTokenStatus,
  pastedCredentialError,
  storable,
} from '../lib/connection-fields.js'
import { revokeConnectionGrant } from '../lib/connection-oauth.js'
import { pastedTokenRefusal, requirePastedTokens } from '../lib/feature-switches.js'

const projectsFields = {
  /** Serves every project, including ones created later. */
  allProjects: z.boolean().optional(),
  /** The projects it serves when not all of them; implies `allProjects: false`. */
  projectIds: z.array(z.string().min(1).max(100)).max(500).optional(),
}

const createConnectionSchema = z.object({
  provider: z.string().min(1).max(100),
  credentials: z.record(z.string(), z.string()),
  name: z.string().min(1).max(255),
  ...projectsFields,
})

const updateConnectionSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  /** Merged into what is stored: `{ apiToken }` alone replaces the token and keeps the account. */
  credentials: z.record(z.string(), z.string()).optional(),
  ...projectsFields,
})

/** `leaveRunning=true`: delete it even with workflows deployed, recording them as down and leaving their Workers. */
const deleteConnectionQuery = z.object({ leaveRunning: z.enum(['true', 'false']).optional() })

/** Why a key can't delete an account anyway. */
export const LEAVE_RUNNING_BY_PERSON =
  'Only a person can delete an account that workflows are still deployed with'

const listQuerySchema = paginationQuerySchema.extend({
  /** Only connections serving this project, by id or by slug. */
  projectId: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
})

const INVALID_PROJECTS = { error: 'Pick projects from this organization', field: 'projects' }

/**
 * Who reads project names in the list: a person by their roles; a project or
 * workspace key its own project; an organization key as its creator now —
 * keys outlive a demotion, and must not keep the sight it took (review L1).
 */
function listReader(c: Context<AppEnv>): ConnectionListOptions['visibleTo'] {
  // A scoped key sees project names only for the projects it reaches — a
  // project key its own set, a workspace key its one project — never its
  // creator's full set (which would leak out-of-scope project identifiers).
  const level = apiKeyLevel(c)
  if (level === 'project') return { projectIds: apiKeyProjectScopes(c) }
  if (level === 'workspace') {
    const project = apiKeyProjectHome(c)
    return { projectIds: project ? [project] : [] }
  }
  return { userId: c.get('userId') }
}

/** `allProjects` / `projectIds` as the adapter takes them; a list alone narrows. */
function coverageOf(body: { allProjects?: boolean; projectIds?: string[] }) {
  if (body.allProjects === undefined && body.projectIds === undefined) return {}
  const allProjects = body.allProjects ?? false
  return { allProjects, projectIds: allProjects ? [] : (body.projectIds ?? []) }
}

export function createConnectionRoutes() {
  const connections = new Hono<AppEnv>()

  connections.get('/', zValidator('query', listQuerySchema), async (c) => {
    const { cursor, limit, projectId, project } = c.req.valid('query')
    const result = await c.get('db').listConnections(c.get('organizationId'), {
      cursor,
      limit,
      project: projectId ? { id: projectId } : project ? { slug: project } : undefined,
      visibleTo: listReader(c),
    })
    return c.json({ data: result.data.map(connectionSummary), nextCursor: result.nextCursor })
  })

  // The organization's own accounts with only what an accounts page shows:
  // no creator, projects or deployments, and never the credentials.
  connections.get('/accounts', zValidator('query', paginationQuerySchema), async (c) => {
    const { cursor, limit } = c.req.valid('query')
    // Accounts are what people connected: what the instance operates is not one.
    const result = await c
      .get('db')
      .listConnectionAccounts(
        c.get('organizationId'),
        { cursor, limit },
        { excludeProviders: instanceOperatedProviders() },
      )
    return c.json({ data: result.data.map(connectionAccount), nextCursor: result.nextCursor })
  })

  // Every account connected here comes with a pasted token; OAuth connects through its own routes.
  connections.post(
    '/',
    requirePastedTokens(),
    zValidator('json', createConnectionSchema),
    async (c) => {
      const db = c.get('db')
      const organizationId = c.get('organizationId')
      const body = c.req.valid('json')
      const provider = providerNamed(body.provider)
      if (!provider) return c.json({ error: `Unsupported provider: ${body.provider}` }, 400)
      const invalid =
        pastedCredentialError(body.credentials) ?? credentialError(body.provider, body.credentials)
      if (invalid) return c.json(invalid, 400)

      // "Check token and connect": nothing is stored for a token the provider refuses.
      const check = await checkCredentialsGated(c, provider, body.credentials)
      if (!check.ok) return check.response

      const conn = await db.createConnection({
        id: nanoid(),
        organizationId,
        createdBy: c.get('userId'),
        provider: body.provider,
        ...storable(body.provider, body.credentials),
        name: body.name,
        ...coverageOf(body),
        token: check.token,
        visibleTo: listReader(c),
      })
      if (!conn) return c.json(INVALID_PROJECTS, 400)
      await recordAudit(c, {
        event: 'connection.create',
        facts: { name: body.name, provider: body.provider },
      })
      return c.json(connectionSummary(conn), 201)
    },
  )

  connections.post(
    '/verify-token',
    requirePastedTokens(),
    zValidator(
      'json',
      z.object({
        provider: z.string().min(1),
        credentials: z.record(z.string(), z.string()),
      }),
    ),
    async (c) => {
      const body = c.req.valid('json')
      const provider = acceptsConnections(body.provider) ? providerNamed(body.provider) : null
      if (!provider?.inspectCredentials) {
        return c.json({ error: `Unsupported provider: ${body.provider}` }, 400)
      }
      // Asks which accounts the token reaches. A named account is only used to
      // verify an account-owned token at it, never to refuse the check.
      const check = await checkCredentialsGated(c, provider, body.credentials, {
        listAccounts: true,
        checkAccount: false,
      })
      if (!check.ok) {
        // A refused token reads as `valid: false`, as this route always answered.
        if (check.response.status === 400) {
          return c.json({ valid: false, accounts: [], expiresAt: null })
        }
        return check.response
      }
      return c.json({
        valid: true,
        accounts: check.inspection.accounts,
        expiresAt: check.inspection.expiresAt,
      })
    },
  )

  connections.patch('/:id', zValidator('json', updateConnectionSchema), async (c) => {
    const db = c.get('db')
    const id = c.req.param('id')
    const organizationId = c.get('organizationId')
    const body = c.req.valid('json')
    const before = c.get('connection')
    if (!before) return c.json({ error: 'Not found' }, 404)
    if (isInstanceOperated(before.provider)) return c.json({ error: MANAGED_CONNECTION }, 403)

    let secret: ReturnType<typeof storable> | undefined
    let token: ConnectionTokenCheck | undefined
    let move: ReturnType<typeof accountMove> = 'same'
    // When the stored credentials were read: a new token is merged onto them, so it lands only on that row.
    let readAt: string | undefined
    const refusal = body.credentials ? pastedTokenRefusal(c) : null
    if (refusal) return refusal
    if (body.credentials) {
      // Only a new token reads what is stored: the account it is merged onto.
      const stored = await db.getProviderConnectionById(id, organizationId)
      if (!stored) return c.json({ error: 'Not found' }, 404)
      if (authKindOf(stored.credentials) === 'oauth') {
        return c.json(
          { error: 'This connection uses OAuth. Reconnect it instead of replacing a token.' },
          400,
        )
      }
      const pasted = pastedCredentialError(body.credentials)
      if (pasted) return c.json(pasted, 400)
      const readable = readCredentials(stored.credentials)
      // Stored credentials that can't be read (saved under another encryption key) name no account to
      // merge a token onto: the new token comes with its account, or the provider's rule refuses it.
      if (readable === null && !body.credentials['accountId']) {
        return c.json({ error: UNREADABLE_NEEDS_ACCOUNT, field: 'accountId' }, 400)
      }
      const merged = { ...readable, ...body.credentials }
      const invalid = credentialError(before.provider, merged)
      if (invalid) return c.json(invalid, 400)
      const provider = providerNamed(before.provider)
      if (!provider) return c.json({ error: `Unsupported provider: ${before.provider}` }, 400)
      const check = await checkCredentialsGated(c, provider, merged)
      if (!check.ok) return check.response
      secret = storable(before.provider, merged)
      token = check.token
      move = accountMove(stored, merged)
      readAt = stored.updatedAt
    }

    const coverage = coverageOf(body)
    const write = {
      organizationId,
      ...(body.name && { name: body.name }),
      ...coverage,
      visibleTo: listReader(c),
      // Decided in the write itself: a deploy may finish while the token is being checked.
      unlessDeployed: move !== 'same',
      // So may a reconnect: a token merged onto credentials that were replaced meanwhile would
      // overwrite the new grant, which nothing could then withdraw.
      ...(readAt !== undefined && { expectedUpdatedAt: readAt }),
    }
    const conn = await db.updateConnection(
      id,
      // A new token: the old one's warnings no longer hold, and go with the write.
      secret
        ? { ...write, ...secret, token, clearNotices: noticeGroup.connectionTokens(id) }
        : write,
    )
    // The row was there when the request began (the ownership read): a write that
    // changed nothing was refused by its project list, by what is still deployed
    // with it, by a write that landed since the credentials were read, or lost to a delete.
    if (!conn) {
      const stillDeployed = move !== 'same' ? await db.countStillDeployedOnConnection(id) : 0
      if (stillDeployed) {
        const reason = move === 'unknown' ? 'accountUnknown' : 'accountChange'
        return c.json({ error: STILL_DEPLOYED_REASONS[reason](stillDeployed) }, 409)
      }
      if (readAt !== undefined) {
        const now = await db.getConnectionPlace(id, organizationId)
        if (now && now.updatedAt !== readAt) return c.json({ error: CHANGED_MEANWHILE }, 409)
      }
      return (coverage.projectIds?.length ?? 0) > 0
        ? c.json(INVALID_PROJECTS, 400)
        : c.json({ error: 'Not found' }, 404)
    }
    const change = [
      body.name && body.name !== before.name ? `Renamed from ${before.name}` : null,
      body.credentials ? 'Credentials changed' : null,
      body.allProjects !== undefined || body.projectIds !== undefined ? 'Projects changed' : null,
    ].filter((part): part is string => part !== null)
    if (change.length > 0) {
      await recordAudit(c, {
        event: 'connection.update',
        facts: { name: conn.name, change: change.join(', ') },
      })
    }
    return c.json(connectionSummary(conn))
  })

  connections.delete('/:id', zValidator('query', deleteConnectionQuery), async (c) => {
    const db = c.get('db')
    const before = c.get('connection')
    if (before && isInstanceOperated(before.provider)) {
      return c.json({ error: MANAGED_CONNECTION }, 403)
    }
    // Deleting it anyway leaves Workers running with nothing here to stop them: a person decides that,
    // never a key, as with removing one deployment without taking it down.
    const leaveRunning = c.req.valid('query').leaveRunning === 'true'
    if (leaveRunning && !isSession(c)) return c.json({ error: LEAVE_RUNNING_BY_PERSON }, 403)
    // The delete hands back what the row held, and its token warnings go in the
    // same unit. One that found the row already gone (a concurrent delete)
    // records nothing and withdraws nothing.
    const id = c.req.param('id')
    const outcome = await db.deleteConnection(id, c.get('organizationId'), {
      clearNotices: noticeGroup.connectionTokens(id),
      ...(leaveRunning && { leaveRunning: { takenDownBy: c.get('userId') ?? null } }),
    })
    // Workflows are still deployed with it: its credentials are the only way to take their workers down.
    // Refused before anything is withdrawn on Cloudflare, so the account goes on working.
    if (outcome !== 'missing' && 'stillDeployed' in outcome) {
      if (outcome.stillDeployed === 0) return c.json({ error: CHANGED_MEANWHILE }, 409)
      if (leaveRunning) {
        const reason = outcome.locked ? 'accountLocked' : 'accountDeploying'
        return c.json({ error: STILL_DEPLOYED_REASONS[reason] }, 409)
      }
      // A person may delete it anyway (unless a lock holds it): `field` tells the dashboard to offer that.
      // Only a person is told which workflows: an organization key reads no workflow.
      const person = isSession(c)
      const anyway = person && !outcome.locked
      return c.json(
        {
          error: STILL_DEPLOYED_REASONS.account(
            outcome.stillDeployed,
            person ? outcome.names : [],
            anyway,
          ),
          ...(anyway && { field: 'leaveRunning' }),
        },
        409,
      )
    }
    if (outcome !== 'missing') {
      // A deleted row must not leave AwaitStep authorized on Cloudflare. Only once it is gone: a
      // refused delete must leave the working account alone.
      await revokeConnectionGrant(c, outcome.deleted)
      const left = outcome.left ?? []
      const workers = [...new Set(left.map((l) => l.worker))].sort().join(', ')
      // Each workflow's own log says it was recorded as down with its Worker left, as Remove here does:
      // one write for them all.
      await recordAudit(
        c,
        {
          event: 'connection.delete',
          facts: { name: outcome.deleted.name, ...(workers && { worker: workers.slice(0, 200) }) },
        },
        ...left.map((l) => ({
          event: 'workflow.takedown.forgotten' as const,
          facts: {
            name: l.name,
            provider: outcome.deleted.name,
            worker: l.worker,
            change: 'Its account was deleted',
            ...(l.version !== null && { version: l.version }),
          },
          projectId: l.projectId,
          workspaceId: l.workspaceId,
        })),
      )
    }
    return c.json({ ok: true })
  })

  return connections
}

/** The list's row: the account by its suffix, never the credentials. */
function connectionSummary(row: ConnectionListRow): ConnectionSummary {
  return {
    id: row.id,
    provider: row.provider,
    ...managedMark(row.provider),
    name: row.name,
    createdByName: row.createdByName,
    accountSuffix: row.accountSuffix,
    authKind: row.authKind,
    canDeploy: canDeployNow(row),
    allProjects: row.allProjects,
    projects: row.projects,
    hiddenProjects: row.hiddenProjects,
    tokenStatus: parseTokenStatus(row.tokenStatus),
    tokenExpiresAt: row.tokenExpiresAt,
    tokenCheckedAt: row.tokenCheckedAt,
    deployments: row.deployments,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** An accounts page's row: no credentials are read for it. */
function connectionAccount(row: ConnectionAccountRow): ConnectionAccount {
  return {
    id: row.id,
    name: row.name,
    accountSuffix: row.accountSuffix,
    authKind: row.authKind,
    canDeploy: canDeployNow(row),
    tokenStatus: parseTokenStatus(row.tokenStatus),
  }
}
