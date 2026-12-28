import { Hono, type Context } from 'hono'
import { z } from 'zod'
import {
  describeKeyGrid,
  grantsAboveCeiling,
  keyScopesOf,
  normalisePermissions,
  parseKeyPermissions,
  type KeyLevel,
} from '@awaitstep/ir'
import type { HeldApiKey } from '@awaitstep/db'
import { recordAudit } from '../lib/audit.js'
import { apiKeyRevoked } from '../lib/extension-hooks.js'
import { keyExpirySchema } from '../lib/key-expiry.js'
import { keyAuditPlace, keyGrid, keyHome } from '../lib/key-place.js'
import { newKeySecret } from '../lib/key-secret.js'
import { zValidator } from '../lib/validation.js'
import { addressedLevel, levelCan } from '../middleware/level.js'
import type { AppEnv } from '../types.js'

// Changing a key that stays: its expiry and grid, or its secret. Session-only
// and addressed at the key's home, like the revoke of a whole key.

const CHANGED = 'This key changed since you opened it. Reload the page and try again.'

const STRAYED =
  'This key works in a project that moved to another organization. Create a new key instead.'

const permissionsSchema = z.record(z.string(), z.array(z.string()))

/** `seen` is what the caller was shown: a key changed by someone else since is left alone. */
const editSchema = z
  .object({
    permissions: permissionsSchema.optional(),
    expiresAt: keyExpirySchema.optional(),
    seen: z.object({ permissions: permissionsSchema, expiresAt: z.string().nullable() }),
  })
  .refine(
    (body) => body.permissions !== undefined || body.expiresAt !== undefined,
    'Send permissions, expiresAt or both',
  )

const regenerateSchema = z.object({
  expiresAt: keyExpirySchema.optional(),
  /** The key as listed: `<keyPrefix>…<keySuffix>`. */
  seen: z.string().max(64),
})

const instant = (at: string | null) => (at === null ? null : Date.parse(at))
const isExpired = (key: HeldApiKey) =>
  key.expiresAt !== null && Date.parse(key.expiresAt) <= Date.now()

/** The grid as stored text, whatever order it was written or sent in. */
function gridText(level: KeyLevel, value: string | Record<string, string[]>): string {
  return JSON.stringify(normalisePermissions(level, parseKeyPermissions(value) ?? {}))
}

/** The log is stored in words, the same for every reader: the day in UTC. */
const EXPIRY_DAY = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

/** A new expiry in the log's words; nothing when it stayed. */
function movedExpiry(from: string | null, to: string | null): string | undefined {
  if (instant(from) === instant(to)) return undefined
  return to === null ? 'Never expires' : `Expires ${EXPIRY_DAY.format(new Date(to))}`
}

/** The addressed level, when the caller manages keys there. */
function managedLevel(c: Context<AppEnv>): { level: KeyLevel } | { refusal: Response } {
  const can = levelCan(c, 'manageKeys')
  if (can.allowed) return { level: addressedLevel(c) }
  return { refusal: c.json({ error: can.reason ?? 'Forbidden' }, 403) }
}

/** Whatever remembers the key by its hash forgets it: the secret or what it may do is not that any more. */
function forgetKey(c: Context<AppEnv>, key: HeldApiKey) {
  return apiKeyRevoked(c.get('db'), {
    organizationId: c.get('organizationId'),
    keyId: key.id,
    keyHash: key.keyHash,
  })
}

export const keyChanges = new Hono<AppEnv>()

/** Changes what a working key may do and when it expires; the key itself stays the same. */
keyChanges.patch('/:id', zValidator('json', editSchema), async (c) => {
  const managed = managedLevel(c)
  if ('refusal' in managed) return managed.refusal
  const home = keyHome(c, managed.level)
  const body = c.req.valid('json')
  const key = await c.get('db').getHeldApiKey(c.req.param('id'), home)
  if (!key) return c.json({ error: 'Not found' }, 404)
  if (isExpired(key)) {
    return c.json({ error: 'This key has expired. Regenerate it instead.' }, 409)
  }
  if (
    gridText(key.level, body.seen.permissions) !== gridText(key.level, key.permissions) ||
    instant(body.seen.expiresAt) !== instant(key.expiresAt)
  ) {
    return c.json({ error: CHANGED }, 409)
  }
  if (key.strayed) return c.json({ error: STRAYED }, 409)
  if (!key.opens) {
    return c.json(
      {
        error:
          'The person who created this key can no longer open every place it works in. Regenerate it instead.',
      },
      403,
    )
  }
  const checked = keyGrid(key.level, body.permissions ?? parseKeyPermissions(key.permissions) ?? {})
  if ('problem' in checked) {
    return c.json(
      {
        error: 'Validation failed',
        details: [{ path: 'permissions', message: checked.problem }],
      },
      422,
    )
  }
  const { grid } = checked
  // The key acts with its creator's access, so only they add to what it may do with it.
  const added = grantsAboveCeiling(parseKeyPermissions(key.permissions) ?? {}, grid)
  if (added.length > 0 && key.createdBy !== c.get('userId')) {
    return c.json(
      {
        error:
          'Only the person this key belongs to can add permissions. To add them yourself, regenerate the key first.',
      },
      403,
    )
  }
  const expiresAt = body.expiresAt === undefined ? key.expiresAt : body.expiresAt
  const edited = await c.get('db').editApiKey(key, home, {
    permissions: JSON.stringify(grid),
    scopes: JSON.stringify(keyScopesOf(key.level, grid)),
    expiresAt,
  })
  if (!edited) return c.json({ error: CHANGED }, 409)
  await forgetKey(c, key)
  await recordAudit(c, {
    event: 'api_key.update',
    facts: {
      name: key.name,
      change: movedExpiry(key.expiresAt, expiresAt),
      summary: describeKeyGrid(grid),
    },
    ...keyAuditPlace(c, managed.level),
  })
  return c.json({ id: key.id })
})

/**
 * Gives a key a new secret, answered once: the same places and permissions,
 * the old secret refused from then on. A key acts with its holder's access, so
 * it is the caller's from now on. An expired key needs a new expiry.
 */
keyChanges.post('/:id/regenerate', zValidator('json', regenerateSchema), async (c) => {
  const managed = managedLevel(c)
  if ('refusal' in managed) return managed.refusal
  const home = keyHome(c, managed.level)
  const body = c.req.valid('json')
  const userId = c.get('userId')
  const key = await c.get('db').getHeldApiKey(c.req.param('id'), home, userId)
  if (!key) return c.json({ error: 'Not found' }, 404)
  if (body.seen !== `${key.keyPrefix}…${key.keySuffix ?? ''}`) {
    return c.json({ error: CHANGED }, 409)
  }
  if (isExpired(key) && body.expiresAt === undefined) {
    return c.json(
      {
        error: 'Validation failed',
        details: [
          { path: 'expiresAt', message: 'This key has expired. Pick when the new one expires.' },
        ],
      },
      422,
    )
  }
  if (key.strayed) return c.json({ error: STRAYED }, 409)
  if (!key.opens) {
    return c.json(
      {
        error:
          'You can’t open every place this key works in. Ask someone who can to regenerate it.',
      },
      403,
    )
  }
  const { rawKey, stored } = await newKeySecret()
  const expiresAt = body.expiresAt === undefined ? key.expiresAt : body.expiresAt
  const replaced = await c.get('db').replaceApiKeySecret(key, home, {
    ...stored,
    expiresAt,
    createdBy: userId,
  })
  if (!replaced) return c.json({ error: CHANGED }, 409)
  await forgetKey(c, key)
  const permissions = parseKeyPermissions(key.permissions) ?? {}
  await recordAudit(c, {
    event: 'api_key.regenerate',
    facts: {
      name: key.name,
      ...(key.createdBy !== userId && { person: key.createdByName ?? undefined }),
      change: movedExpiry(key.expiresAt, expiresAt),
      summary: describeKeyGrid(permissions),
    },
    ...keyAuditPlace(c, managed.level),
  })
  return c.json({ id: key.id, name: key.name, level: key.level, permissions, key: rawKey })
})
