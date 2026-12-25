import { apiKeyRevoked } from '../lib/extension-hooks.js'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import { consentPlaces, existingAccess } from '../lib/consent-places.js'
import { AGENT_GRANT_LIFETIME_MS } from '../lib/agent-grants.js'
import { requireFeature } from '../lib/feature-switches.js'
import {
  KEY_LEVELS,
  agentGrantCeiling,
  countGrants,
  describeKeyGrid,
  grantsAboveCeiling,
  grantsOutsideLevel,
  keyScopesOf,
  normalisePermissions,
  orgCapabilities,
  parseKeyPermissions,
  type KeyLevel,
  type KeyPermissions,
} from '@awaitstep/ir'
import type {
  ApiKeyListItem,
  ApiKeyRecord,
  ApiKeyScopeTarget,
  ApiKeyTarget,
  CreateApiKeyData,
  RevokedApiKey,
} from '@awaitstep/db'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import { addressedLevel, levelCan } from '../middleware/level.js'
import { recordAudit, type AuditRecord } from '../lib/audit.js'
import { notify } from '../lib/notify.js'
import type { AppEnv } from '../types.js'

// Multi-scope API keys. Session-only, addressed at the HOME level they are
// managed from — `?org=`, `&project=`, `&workspace=` — which the router
// resolved with the caller's roles. One key (one secret) reaches a SET: an
// organization key the whole org; a project-level key a set of projects (one,
// or several picked at the org); a workspace-level key a set of workspaces of
// one project (one, or several picked at the project). Each consumer revokes
// its own slice; the owner's kill-switch revokes the whole key at once.

const SECRET_LENGTH = 40
const PREFIX_LENGTH = 8
const SUFFIX_LENGTH = 4

const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(255),
  level: z.enum(KEY_LEVELS as [KeyLevel, ...KeyLevel[]]),
  /** The grid: `{ "<resource>": ["<action>", …] }`, cells the level offers. */
  permissions: z.record(z.string(), z.array(z.string())),
  /** A project-level key's projects — several only when created at the organization. */
  projectIds: z.array(z.string().min(1)).max(100).optional(),
  /** A workspace-level key's workspaces — several only when created at the project. */
  workspaceIds: z.array(z.string().min(1)).max(100).optional(),
  // A key minted already expired would answer 401 to its first call.
  expiresAt: z
    .string()
    .datetime()
    .refine((value) => Date.parse(value) > Date.now(), 'expiresAt must be in the future')
    .nullable()
    .optional(),
})

/** The whole-key kill-switch target: the key's home is the addressed level. */
function targetOf(c: Context<AppEnv>, level: KeyLevel): ApiKeyTarget {
  if (level === 'workspace') return { level, workspaceId: c.get('workspaceId')! }
  if (level === 'project') return { level, projectId: c.get('projectId') }
  return { level, organizationId: c.get('organizationId') }
}

/**
 * A key as the keys pages read it: no hash, no parent, the grid as an object,
 * and its scope set. The secret's last four characters go only to someone who
 * can manage keys at the addressed level; everyone else sees the prefix.
 */
function keyRecord(key: ApiKeyRecord | ApiKeyListItem, { withSuffix }: { withSuffix: boolean }) {
  return {
    id: key.id,
    level: key.level,
    name: key.name,
    keyPrefix: key.keyPrefix,
    ...(withSuffix && key.keySuffix ? { keySuffix: key.keySuffix } : {}),
    permissions: parseKeyPermissions(key.permissions) ?? {},
    expiresAt: key.expiresAt,
    lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt,
    createdAt: key.createdAt,
    createdByName: 'createdByName' in key ? key.createdByName : null,
    projects: 'projects' in key ? key.projects : [],
    workspaces: 'workspaces' in key ? key.workspaces : [],
  }
}

/** Where a key event is recorded: the home level the key belongs to. */
function auditPlace(
  c: Context<AppEnv>,
  level: KeyLevel,
): Pick<AuditRecord, 'projectId' | 'workspaceId'> {
  if (level === 'organization') return {}
  return {
    projectId: c.get('projectId'),
    workspaceId: level === 'workspace' ? c.get('workspaceId') : null,
  }
}

/** The addressed place's name: the one a slice revoke takes the key out of. */
function placeName(c: Context<AppEnv>, level: KeyLevel): string | undefined {
  if (level === 'workspace') return c.get('workspace')?.name ?? c.get('workspaceName')
  return level === 'project' ? c.get('projectName') : undefined
}

/**
 * After a revoke from a keys page: logs it, as an agent app's when it was one,
 * and tells whoever connected that app. A revoke that left the key live
 * elsewhere (one place's slice) says so in the log. `notify` never tells the
 * person who did it, so revoking your own app sends nothing.
 */
async function keyRevoked(c: Context<AppEnv>, revoked: RevokedApiKey, level: KeyLevel) {
  await apiKeyRevoked(c.get('db'), {
    organizationId: c.get('organizationId'),
    keyId: revoked.id,
    keyHash: revoked.keyHash,
  })
  const agentApp = revoked.source === 'oauth'
  const place = placeName(c, level)
  const sliceOnly = revoked.revokedAt === null && place !== undefined
  await recordAudit(c, {
    event: agentApp ? 'agent_app.revoke' : 'api_key.revoke',
    facts: {
      name: revoked.name,
      ...(sliceOnly && { place }),
      ...(agentApp && { reason: 'Disconnected from API keys' }),
    },
    ...auditPlace(c, level),
  })
  if (!agentApp) return
  const where = auditPlace(c, level)
  await notify(c, {
    event: 'agent_app.disconnected',
    organizationId: c.get('organizationId'),
    ...where,
    // One note per place it was cut off from: a second place's revoke is news too.
    groupKey: `agent_app.disconnected:${revoked.id}:${where.workspaceId ?? where.projectId ?? 'org'}`,
    meta: {
      person: c.get('user')?.name ?? undefined,
      name: revoked.name,
      ...(level === 'workspace' && { workspace: place }),
    },
    recipients: { users: [revoked.createdBy] },
  })
}

export const apiKeys = new Hono<AppEnv>()

/**
 * The keys of the addressed level: `?org=` the organization's own keys and
 * its multi-project keys (paged); `&project=` the project's own keys, the keys
 * reaching it, and a count per workspace the caller can open; `&workspace=`
 * the workspace's own keys and the keys reaching it.
 */
apiKeys.get('/', zValidator('query', paginationQuerySchema), async (c) => {
  const db = c.get('db')
  const level = addressedLevel(c)
  const { cursor, limit } = c.req.valid('query')
  if (level === 'organization') {
    const can = levelCan(c, 'manageKeys')
    if (!can.allowed) return c.json({ error: can.reason ?? 'Forbidden' }, 403)
    const result = await db.listApiKeysByOrganization(c.get('organizationId'), { cursor, limit })
    return c.json({
      data: result.data.map((key) => keyRecord(key, { withSuffix: true })),
      nextCursor: result.nextCursor,
    })
  }
  // An organization admin sees a reaching bundle's whole scope set; a mere
  // project/workspace admin sees only the slice reaching the place they manage.
  const orgRole = c.get('orgRole')
  const fullReach = !!orgRole && orgCapabilities(orgRole).manageSettings.allowed
  const now = new Date().toISOString()
  if (level === 'project') {
    // Viewers do not see a key list: the project's members (and the org's
    // owners and admins, who are project admins everywhere) do.
    const projectRole = c.get('projectRole')
    if (!projectRole) {
      return c.json({ error: 'Only project members can list API keys' }, 403)
    }
    const withSuffix = projectRole === 'admin'
    const projectId = c.get('projectId')
    const [rows, workspaceCounts] = await Promise.all([
      db.listApiKeysByProject(c.get('organizationId'), projectId, c.get('userId'), fullReach, now),
      db.countApiKeysByWorkspace(projectId, c.get('userId')),
    ])
    return c.json({
      own: rows.own.map((key) => keyRecord(key, { withSuffix })),
      reaching: rows.reaching.map((key) => keyRecord(key, { withSuffix })),
      workspaceCounts,
    })
  }
  // A workspace Viewer does not see the list; its Editors and Admins do.
  const workspaceRole = c.get('workspaceRole')
  if (!workspaceRole || workspaceRole === 'viewer') {
    return c.json({ error: 'Only workspace editors can list API keys' }, 403)
  }
  const withSuffix = workspaceRole === 'admin'
  const rows = await db.listApiKeysByWorkspace(c.get('workspaceId')!, now, fullReach)
  return c.json({
    own: rows.own.map((key) => keyRecord(key, { withSuffix })),
    reaching: rows.reaching.map((key) => keyRecord(key, { withSuffix })),
  })
})

/**
 * Mint a key at the addressed home level, with the grid the level offers and
 * the scope set it reaches. The secret is returned once, here, and never
 * again. The adapter writes the key and all its scope rows as one unit, only
 * if the creator can open every scope (all-or-nothing).
 */
/** Where a new key reaches and what it may do: shared by keys and agent-app grants. */
type KeyPlacement = Pick<
  z.infer<typeof createApiKeySchema>,
  'level' | 'permissions' | 'projectIds' | 'workspaceIds'
>

/**
 * The key row a placement mints at the addressed level, or the refusal: the
 * grid the level offers, and the scope set (one place, or several picked a
 * level above).
 */
async function keyDataFor(
  c: Context<AppEnv>,
  body: KeyPlacement,
  row: {
    name: string
    expiresAt: string | null
    rawKey: string
    oauth?: CreateApiKeyData['oauth']
  },
): Promise<{ data: CreateApiKeyData; grid: KeyPermissions } | { refusal: Response }> {
  const addressed = addressedLevel(c)
  const invalid = (message: string) => ({
    refusal: c.json(
      { error: 'Validation failed', details: [{ path: 'permissions', message }] },
      422,
    ),
  })
  const permissions = parseKeyPermissions(body.permissions)
  if (!permissions) return invalid('Unknown resource or action')
  const outside = grantsOutsideLevel(body.level, permissions)
  if (outside.length > 0) {
    return invalid(`Not available on this kind of key: ${outside.join(', ')}`)
  }
  const grid = normalisePermissions(body.level, permissions)
  if (countGrants(body.level, grid) === 0) return invalid('Pick at least one permission')

  const organizationId = c.get('organizationId')
  const common = {
    id: nanoid(),
    createdBy: c.get('userId'),
    name: row.name,
    keyHash: await hashApiKey(row.rawKey),
    keyPrefix: row.rawKey.slice(0, PREFIX_LENGTH),
    keySuffix: row.rawKey.slice(-SUFFIX_LENGTH),
    permissions: JSON.stringify(grid),
    scopes: JSON.stringify(keyScopesOf(body.level, grid)),
    expiresAt: row.expiresAt,
    ...(row.oauth && { oauth: row.oauth }),
  }

  const addressError = (message: string) => ({ refusal: c.json({ error: message }, 400) })
  let data: CreateApiKeyData
  if (body.level === 'organization') {
    if (addressed !== 'organization')
      return addressError('Address the organization for an organization key')
    data = { ...common, level: 'organization', organizationId }
  } else if (body.level === 'project') {
    // A project key spans projects only when created at the organization; at a
    // project it is for that project alone.
    let projectIds: string[]
    if (addressed === 'project') projectIds = [c.get('projectId')]
    else if (addressed === 'organization') {
      projectIds = [...new Set(body.projectIds ?? [])]
      if (projectIds.length === 0) return addressError('Pick at least one project')
    } else return addressError('Address the organization or a project for a project key')
    data = { ...common, level: 'project', organizationId, projectIds }
  } else {
    // A workspace key spans workspaces only when created at the project; at a
    // workspace it is for that workspace alone. Its workspaces are that
    // project's.
    let workspaceIds: string[]
    let projectId: string
    if (addressed === 'workspace') {
      projectId = c.get('projectId')
      workspaceIds = [c.get('workspaceId')!]
    } else if (addressed === 'project') {
      projectId = c.get('projectId')
      workspaceIds = [...new Set(body.workspaceIds ?? [])]
      if (workspaceIds.length === 0) return addressError('Pick at least one workspace')
    } else return addressError('Address a project or a workspace for a workspace key')
    data = { ...common, level: 'workspace', organizationId, projectId, workspaceIds }
  }
  return { data, grid }
}

apiKeys.post('/', zValidator('json', createApiKeySchema), async (c) => {
  const db = c.get('db')
  const addressed = addressedLevel(c)
  const body = c.req.valid('json')
  const can = levelCan(c, 'manageKeys')
  if (!can.allowed) return c.json({ error: can.reason ?? 'Forbidden' }, 403)

  const rawKey = `ask_${nanoid(SECRET_LENGTH)}`
  const minting = await keyDataFor(c, body, {
    name: body.name,
    expiresAt: body.expiresAt ?? null,
    rawKey,
  })
  if ('refusal' in minting) return minting.refusal
  const { data, grid } = minting

  const apiKey = await db.createApiKey(data)
  if (!apiKey) {
    return c.json(
      {
        error:
          'One of those projects or workspaces isn’t in this organization, or you can’t open it.',
      },
      403,
    )
  }
  await recordAudit(c, {
    event: 'api_key.create',
    facts: { name: body.name, summary: describeKeyGrid(grid) },
    ...auditPlace(c, addressed),
  })
  // The reveal carries the secret once; the scope set is returned as ids (the
  // keys page refetches the named rows), so a freshly minted key renders like
  // a listed one.
  const listed: ApiKeyListItem = {
    ...apiKey,
    createdByName: c.get('user')?.name ?? null,
    projects:
      data.level === 'project'
        ? data.projectIds.map((projectId) => ({
            projectId,
            projectName: null,
            projectSlug: null,
            revokedAt: null,
          }))
        : [],
    workspaces:
      data.level === 'workspace'
        ? data.workspaceIds.map((id) => ({
            workspace: c.get('workspace') ?? { id, slug: '', name: '', colour: 'green' },
            revokedAt: null,
          }))
        : [],
  }
  return c.json({ ...keyRecord(listed, { withSuffix: true }), key: rawKey }, 201)
})

const createGrantSchema = createApiKeySchema
  .pick({ level: true, permissions: true, projectIds: true, workspaceIds: true })
  .extend({
    clientId: z.string().trim().min(1).max(255),
    clientName: z.string().trim().min(1).max(100).optional(),
  })

/**
 * The agent consent page: where the signed-in person may let the app work in
 * this organization, how far their role reaches in each place, and the access
 * this app already has from them, which approving replaces. Dashboard-only.
 */
apiKeys.get('/oauth-grant/page', requireFeature('agents'), async (c) => {
  if (!c.get('session')) return c.json({ error: 'Sign in to grant access' }, 401)
  const clientId = c.req.query('client_id')
  if (!clientId) return c.json({ error: 'client_id is required' }, 400)
  const db = c.get('db')
  const organizationId = c.get('organizationId')
  const userId = c.get('userId')
  const [projects, existing] = await Promise.all([
    db.listConsentPlaces(organizationId, userId),
    db.getLiveOAuthGrant(userId, clientId, organizationId),
  ])
  const places = consentPlaces(c.get('orgRole'), projects)
  return c.json({
    places,
    existing: existing && {
      access: existingAccess(places, existing),
      placeName: existing.placeName,
      expiresAt: existing.expiresAt,
    },
  })
})

/**
 * An agent app's grant, made on the consent page: a key at the addressed
 * level with the grid the person picked and no secret anyone sees. The
 * consent this session gives next is recorded under it, and the app's tokens
 * act as it; revoking it cuts the app off. It replaces what the app had from
 * this person.
 */
apiKeys.post(
  '/oauth-grant',
  requireFeature('agents'),
  zValidator('json', createGrantSchema),
  async (c) => {
    const session = c.get('session')
    if (!session) return c.json({ error: 'Sign in to grant access' }, 401)
    // Editors connect agents too, never past their own role: each request is
    // checked against that role again, and the grant can't hold a cell above it.
    const reach = agentGrantCeiling(addressedLevel(c), {
      orgRole: c.get('orgRole'),
      projectRole: c.get('projectRole'),
      workspaceRole: c.get('workspaceRole'),
    })
    if (!reach.allowed) return c.json({ error: reach.reason }, 403)
    const body = c.req.valid('json')
    const above = grantsAboveCeiling(reach.ceiling, body.permissions)
    if (above.length > 0) {
      return c.json({ error: `Your role can’t give ${above.join(', ')}` }, 403)
    }
    // Never shown, never usable as a key: the grant is reached by id from a token.
    const rawKey = `ask_${nanoid(SECRET_LENGTH)}`
    const minting = await keyDataFor(c, body, {
      // The app's own name: the keys tables mark it as an agent app beside it.
      name: body.clientName ?? body.clientId,
      expiresAt: new Date(Date.now() + AGENT_GRANT_LIFETIME_MS).toISOString(),
      rawKey,
      oauth: { clientId: body.clientId, sessionId: session.id },
    })
    if ('refusal' in minting) return minting.refusal
    const apiKey = await c.get('db').createApiKey(minting.data)
    if (!apiKey) {
      return c.json(
        {
          error:
            'One of those projects or workspaces isn’t in this organization, or you can’t open it.',
        },
        403,
      )
    }
    // Approving again replaces what the app had from this person, wherever it was.
    const replaced = await c
      .get('db')
      .revokeOtherOAuthGrants(c.get('userId'), body.clientId, apiKey.id)
    await Promise.all(
      replaced.map((old) =>
        apiKeyRevoked(c.get('db'), {
          organizationId: old.organizationId,
          keyId: old.id,
          keyHash: old.keyHash,
        }),
      ),
    )
    await recordAudit(
      c,
      {
        event: 'agent_app.connect',
        facts: { name: apiKey.name, summary: describeKeyGrid(minting.grid) },
        ...auditPlace(c, addressedLevel(c)),
      },
      // Each in the log of the organization it reached.
      ...replaced.map((old) => ({
        event: 'agent_app.revoke' as const,
        facts: { name: old.name, reason: 'Replaced by a new approval' },
        organizationId: old.organizationId,
      })),
    )
    return c.json({ id: apiKey.id }, 201)
  },
)

/**
 * The whole-key kill-switch: the owner revokes every scope at once, from the
 * key's home level. A project or workspace page uses it only on the keys that
 * live there; a key reaching in from elsewhere is dropped a slice at a time
 * (`DELETE /:id/scope`).
 */
apiKeys.delete('/:id', async (c) => {
  const level = addressedLevel(c)
  const can = levelCan(c, 'manageKeys')
  if (!can.allowed) return c.json({ error: can.reason ?? 'Forbidden' }, 403)
  const revoked = await c.get('db').revokeApiKey(c.req.param('id'), targetOf(c, level))
  if (!revoked) return c.json({ error: 'Not found' }, 404)
  await keyRevoked(c, revoked, level)
  return c.json(keyRecord(revoked, { withSuffix: true }))
})

/**
 * Per-consumer revoke: the addressed project or workspace drops its own slice
 * of a shared key without touching the others. When it is the key's last live
 * slice, the key is stamped dead too. Addressed at a project or a workspace,
 * by its admins.
 */
apiKeys.delete('/:id/scope', async (c) => {
  const level = addressedLevel(c)
  if (level === 'organization') {
    return c.json({ error: 'Revoke an organization key with DELETE /:id' }, 400)
  }
  const can = levelCan(c, 'manageKeys')
  if (!can.allowed) return c.json({ error: can.reason ?? 'Forbidden' }, 403)
  const target: ApiKeyScopeTarget =
    level === 'workspace'
      ? { level, keyId: c.req.param('id'), workspaceId: c.get('workspaceId')! }
      : { level, keyId: c.req.param('id'), projectId: c.get('projectId') }
  const revoked = await c.get('db').revokeApiKeyScope(target)
  if (!revoked) return c.json({ error: 'Not found' }, 404)
  await keyRevoked(c, revoked, level)
  return c.json(keyRecord(revoked, { withSuffix: true }))
})
