import type { Context, Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import {
  LAST_INSTANCE_OWNER,
  SELF_HOST_SWITCHES,
  isSelfHostSwitch,
  type SwitchLock,
  parseAllowedDomains,
  type ApiInstanceSettings,
  type ApiInstanceFeatures,
  type ApiInstancePlatform,
  type ApiInstanceMe,
  type ApiInstanceOwnerMissing,
  MAX_REGISTRY_URL_LENGTH,
  parseRegistryUrl,
  describeInstanceChange,
  someoneAt,
  type InstanceOwner,
  type InstanceOwnerInvite,
  type ApiInstanceOwners,
  type ApiAddInstanceOwner,
  OWNERS_ONLY,
  OWNER_INVITE_TTL_MS,
  type SelfHostSwitch,
} from '@awaitstep/ir/self-host'
import type {
  InstanceAssistant,
  InstanceNotifications,
  InstanceOwnerInviteRow,
  InstanceOwnerRow,
  InstanceSettingsRow,
  InstanceStore,
} from '@awaitstep/db/self-host'
import { renderOwnerInviteEmail } from '@awaitstep/email/self-host'
import { DEFAULT_REGISTRY_URL } from '@awaitstep/storage'
import {
  DEFAULT_DEPLOY_LOGGING,
  NODE_LIMIT_RULE,
  describeDeployLogging,
  isDefaultDeployLogging,
  isNodeLimit,
} from '@awaitstep/ir'
import type { AppEnv } from '../types.js'
import { requireSessionAuth } from '../middleware/auth.js'
import { requireConfirmed } from '../middleware/confirm.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { createLogger } from '../lib/logger.js'
import { appliedSwitches, type InstanceRules } from './rules.js'
import { recordInstanceAudit, type InstanceAuditEntry } from './audit.js'
import { mountInstanceNotifications } from './notifications.js'
import { mountInstanceAssistant, type InstanceAssistantOptions } from './assistant.js'

const log = createLogger('instance-settings')

// Instance settings of a self-hosted install, at `/api/ext/instance`: session
// only, instance owners only. Each statement checks the requester is an owner
// in its own WHERE; a null answer is the refusal.

const NO_INVITE = 'No invite is open for that address'
const NOT_AN_OWNER = 'That person isn’t an instance owner'
const NEEDS_OAUTH =
  'Pasted API tokens are the only way to connect Cloudflare here. Set up Cloudflare OAuth first.'
const OWN_SECOND_STEP_FIRST =
  'Add a passkey or an authenticator app to your own account first, in Account → Security.'
const OFF_AT_STARTUP = 'Switched off in this instance’s configuration'

const NO_PROVIDERS = { github: false, google: false, emailLink: false }

const changeSchema = z
  .object({
    signups: z.enum(['open', 'invited']),
    allowedDomains: z.array(z.string().max(260)).max(200),
    orgCreation: z.enum(['anyone', 'owners']),
    requireSecondStep: z.boolean(),
    disabledFeatures: z.array(z.enum(SELF_HOST_SWITCHES)),
    auditLog: z.boolean(),
    // Null goes back to the registry the instance is configured with.
    registryUrl: z
      .string()
      .max(MAX_REGISTRY_URL_LENGTH + 100)
      .nullable(),
    // Null goes back to the limit the instance is configured with.
    nodeLimit: z.number().nullable(),
    setupDone: z.literal(true),
  })
  .partial()
  .strict()

const ownerSchema = z.object({ email: z.string().trim().email().max(320) })

/** The five switches, all required: saving is "these are the defaults now". */
const deployLoggingSchema = z
  .object({
    logs: z.boolean(),
    traces: z.boolean(),
    keepLogs: z.boolean(),
    keepTraces: z.boolean(),
    invocationLogs: z.boolean(),
  })
  .strict()

const platformSchema = z.object({ cloudflare: z.object({ logging: deployLoggingSchema }) }).strict()

function lockedSwitches(c: Context<AppEnv>): Partial<Record<SelfHostSwitch, SwitchLock>> {
  const locked: Partial<Record<SelfHostSwitch, SwitchLock>> = {}
  for (const name of c.get('startupDisabledFeatures')) {
    if (isSelfHostSwitch(name)) locked[name] = { reason: OFF_AT_STARTUP, on: false }
  }
  // With no OAuth a pasted token is the only way to connect: it stays on.
  if (!c.get('cloudflareOAuth') && !locked['connections.apiTokens']) {
    locked['connections.apiTokens'] = { reason: NEEDS_OAUTH, on: true }
  }
  return locked
}

function settingsBody(
  c: Context<AppEnv>,
  row: InstanceSettingsRow & { owners: number },
): ApiInstanceSettings {
  return {
    signups: row.signups,
    allowedDomains: row.allowedDomains,
    orgCreation: row.orgCreation,
    requireSecondStep: row.requireSecondStep,
    owners: row.owners,
    signInMethods: c.get('accountProviders') ?? NO_PROVIDERS,
  }
}

function featuresBody(
  c: Context<AppEnv>,
  row: InstanceSettingsRow & { owners: number },
): ApiInstanceFeatures {
  return {
    // A saved switch that no longer applies (OAuth was removed since) isn't shown as off.
    disabledFeatures: appliedSwitches(row.disabledFeatures, Boolean(c.get('cloudflareOAuth'))),
    auditLog: row.auditLog,
    registryUrl: row.registryUrl,
    nodeLimit: row.nodeLimit,
    owners: row.owners,
    lockedSwitches: lockedSwitches(c),
    defaultRegistryUrl: c.get('remoteNodeRegistry')?.defaultBaseUrl ?? DEFAULT_REGISTRY_URL,
    defaultNodeLimit: c.get('defaultNodeLimit'),
  }
}

function ownerOf(row: InstanceOwnerRow, viewer: string): InstanceOwner {
  return { id: row.id, name: row.name, email: row.email, image: row.image, you: row.id === viewer }
}

function inviteOf(row: InstanceOwnerInviteRow): InstanceOwnerInvite {
  return { email: row.email, invitedAt: row.createdAt, expiresAt: row.expiresAt }
}

/**
 * Tells the invited address, from the same hourly budget as org invitations.
 * The invite is saved either way: past the budget, without a mail service or
 * when the send fails, the owner is told it wasn't emailed.
 */
async function mailOwnerInvite(c: Context<AppEnv>, invite: InstanceOwnerInvite): Promise<boolean> {
  const emails = c.get('emails')
  const user = c.get('user')
  if (!emails || !(await c.get('emailBudget')?.take(c.get('userId'), 1))) return false
  const url = emails.signInUrl()
  try {
    const sent = await emails.sendRendered(invite.email, (brand) =>
      renderOwnerInviteEmail({
        url,
        to: invite.email,
        inviterName: user?.name || user?.email || 'An instance owner',
        expiresAt: invite.expiresAt,
        ...brand,
      }),
    )
    // The link is the public sign-in page, no secret: logged whole without a mail service.
    if (!sent) log.info(`Owner invite for ${invite.email}: sign in at ${url} (no email service)`)
    return sent
  } catch (err) {
    log.error('Failed to email an owner invite', {
      error: err instanceof Error ? err.message : String(err),
    })
    return false
  }
}

/** The Instance settings routes, on the extension's router (`/api/ext/instance`). */
export function instanceRoutes(
  store: InstanceStore,
  rules: InstanceRules,
  notifications: InstanceNotifications,
  assistant: InstanceAssistant,
  assistantOptions?: InstanceAssistantOptions,
) {
  const record = (entry: InstanceAuditEntry) =>
    recordInstanceAudit(store, entry, notifications.alerts)
  return (router: Hono<AppEnv>): void => {
    const userKey = (c: { get: (key: 'userId') => string }): string => c.get('userId')
    const writeLimit = createRateLimiter({ windowMs: 60_000, max: 30, keyGenerator: userKey })

    // A key never reaches these: the person's own session, at a screen.
    router.use('*', requireSessionAuth)
    // Confirm first, then the limit: being asked spends none of the budget.
    for (const [method, path] of [
      ['PATCH', '/settings'],
      ['PATCH', '/platform'],
      ['POST', '/owners'],
      ['DELETE', '/owners/:userId'],
      ['DELETE', '/owner-invites/:email'],
    ] as const) {
      router.on(method, path, requireConfirmed, writeLimit)
    }

    // Whether the signed-in person owns the instance: the account menu's entry.
    router.get('/me', async (c) => {
      const body: ApiInstanceMe = { owner: await store.isOwnerId(c.get('userId')) }
      return c.json(body)
    })

    // Whether INSTANCE_OWNER_EMAIL names an owner nobody has become yet: the
    // dashboard's notice. Only signed-in people learn it, never the address.
    router.get('/owner-missing', async (c) => {
      const body: ApiInstanceOwnerMissing = { ownerMissing: await rules.ownerMissing() }
      return c.json(body)
    })

    mountInstanceNotifications(router, store, notifications)
    mountInstanceAssistant(router, store, assistant, notifications.alerts, assistantOptions)

    router.get('/settings', async (c) => {
      const row = await store.getSettings(c.get('userId'))
      if (!row) return c.json({ error: OWNERS_ONLY }, 403)
      return c.json(settingsBody(c, row))
    })

    router.get('/features', async (c) => {
      const row = await store.getSettings(c.get('userId'))
      if (!row) return c.json({ error: OWNERS_ONLY }, 403)
      return c.json(featuresBody(c, row))
    })

    // Platform settings → Cloudflare: what the Workers this instance deploys
    // record unless their own deploy settings say. The page's own read.
    router.get('/platform', async (c) => {
      const row = await store.getSettings(c.get('userId'))
      if (!row) return c.json({ error: OWNERS_ONLY }, 403)
      const body: ApiInstancePlatform = {
        cloudflare: { logging: row.cloudflareObservability ?? DEFAULT_DEPLOY_LOGGING },
      }
      return c.json(body)
    })

    router.patch('/platform', zValidator('json', platformSchema), async (c) => {
      const userId = c.get('userId')
      const { logging } = c.req.valid('json').cloudflare
      // The built-in values are stored as "the built-in default", so the instance
      // follows it if a later release changes it.
      const row = await store.updateSettings(userId, {
        cloudflareObservability: isDefaultDeployLogging(logging) ? null : logging,
      })
      if (!row) return c.json({ error: OWNERS_ONLY }, 403)
      rules.clear()
      await record({
        userId,
        event: 'instance.update',
        facts: { name: '', change: `Deploy logging: ${describeDeployLogging(logging)}` },
        ip: c.get('clientIp'),
      })
      return c.json({ ok: true })
    })

    router.patch('/settings', zValidator('json', changeSchema), async (c) => {
      const change = c.req.valid('json')
      const userId = c.get('userId')
      let allowedDomains: string[] | undefined
      if (change.allowedDomains !== undefined) {
        const parsed = parseAllowedDomains(change.allowedDomains)
        if ('error' in parsed) return c.json({ error: parsed.error }, 400)
        allowedDomains = parsed.domains
      }
      if (change.disabledFeatures?.includes('connections.apiTokens') && !c.get('cloudflareOAuth')) {
        return c.json({ error: NEEDS_OAUTH }, 400)
      }
      let registryUrl: string | null | undefined = change.registryUrl
      if (typeof change.registryUrl === 'string') {
        const parsed = parseRegistryUrl(change.registryUrl)
        if ('error' in parsed) return c.json({ error: parsed.error }, 400)
        registryUrl = parsed.url
      }
      if (change.nodeLimit != null && !isNodeLimit(change.nodeLimit)) {
        return c.json({ error: NODE_LIMIT_RULE, field: 'nodeLimit' }, 400)
      }
      const row = await store.updateSettings(userId, {
        ...(change.signups !== undefined && { signups: change.signups }),
        ...(allowedDomains !== undefined && { allowedDomains }),
        ...(change.orgCreation !== undefined && { orgCreation: change.orgCreation }),
        ...(change.requireSecondStep !== undefined && {
          requireSecondStep: change.requireSecondStep,
        }),
        ...(change.disabledFeatures !== undefined && {
          disabledFeatures: [...new Set(change.disabledFeatures)],
        }),
        ...(change.auditLog !== undefined && { auditLog: change.auditLog }),
        ...(registryUrl !== undefined && { registryUrl }),
        ...(change.nodeLimit !== undefined && { nodeLimit: change.nodeLimit }),
        ...(change.setupDone && { setupDone: true }),
      })
      if (!row) {
        // The statement refuses both; only on a refusal is it asked which.
        return change.requireSecondStep === true && (await store.isOwnerId(userId))
          ? c.json({ error: OWN_SECOND_STEP_FIRST }, 400)
          : c.json({ error: OWNERS_ONLY }, 403)
      }
      rules.clear()
      await record({
        userId,
        event: 'instance.update',
        facts: {
          name: '',
          change: describeInstanceChange({
            ...change,
            ...(allowedDomains !== undefined && { allowedDomains }),
            ...(registryUrl !== undefined && { registryUrl }),
          }),
        },
        ip: c.get('clientIp'),
      })
      return c.json({ ok: true })
    })

    router.get('/owners', async (c) => {
      const userId = c.get('userId')
      const rows = await store.listOwners(userId)
      if (!rows) return c.json({ error: OWNERS_ONLY }, 403)
      const body: ApiInstanceOwners = {
        owners: rows.owners.map((row) => ownerOf(row, userId)),
        invites: rows.invites.map(inviteOf),
      }
      return c.json(body)
    })

    router.post('/owners', zValidator('json', ownerSchema), async (c) => {
      const userId = c.get('userId')
      // An address no account has proven is invited: its first such sign-in
      // makes that account an owner, past invite-only sign-ups and the domain list.
      const added = await store.addOwner(userId, c.req.valid('json').email, OWNER_INVITE_TTL_MS)
      if (!added) return c.json({ error: OWNERS_ONLY }, 403)
      if ('owner' in added) {
        await record({
          userId,
          event: 'instance.owner_add',
          facts: { name: added.owner.name || someoneAt(added.owner.email) },
          ip: c.get('clientIp'),
        })
        const body: ApiAddInstanceOwner = { owner: ownerOf(added.owner, userId) }
        return c.json(body, 201)
      }
      const invite = inviteOf(added.invite)
      await record({
        userId,
        event: 'instance.owner_invite',
        facts: { name: someoneAt(invite.email) },
        ip: c.get('clientIp'),
      })
      const body: ApiAddInstanceOwner = { invite, emailed: await mailOwnerInvite(c, invite) }
      return c.json(body, 201)
    })

    router.delete('/owner-invites/:email', async (c) => {
      const userId = c.get('userId')
      const email = c.req.param('email')
      if (!(await store.removeOwnerInvite(userId, email))) {
        return (await store.isOwnerId(userId))
          ? c.json({ error: NO_INVITE }, 404)
          : c.json({ error: OWNERS_ONLY }, 403)
      }
      await record({
        userId,
        event: 'instance.owner_invite_withdraw',
        facts: { name: someoneAt(email.toLowerCase()) },
        ip: c.get('clientIp'),
      })
      return c.json({ ok: true })
    })

    router.delete('/owners/:userId', async (c) => {
      const userId = c.get('userId')
      const targetId = c.req.param('userId')
      const removed = await store.removeOwner(userId, targetId)
      if (removed) {
        await record({
          userId,
          event: 'instance.owner_remove',
          facts: { name: removed.name || 'someone' },
          ip: c.get('clientIp'),
        })
        return c.json({ ok: true })
      }
      if (!(await store.isOwnerId(userId))) return c.json({ error: OWNERS_ONLY }, 403)
      // Only the requester can be the last owner: anyone else they name is
      // either not an owner or was removed already.
      return targetId === userId
        ? c.json({ error: LAST_INSTANCE_OWNER }, 409)
        : c.json({ error: NOT_AN_OWNER }, 404)
    })
  }
}
