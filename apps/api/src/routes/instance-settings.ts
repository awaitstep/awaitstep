import { Hono } from 'hono'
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
  MAX_REGISTRY_URL_LENGTH,
  parseRegistryUrl,
  describeInstanceChange,
  someoneAt,
  type InstanceOwner,
  type InstanceOwnerInvite,
  type ApiInstanceOwners,
  type ApiAddInstanceOwner,
  OWNER_INVITE_TTL_MS,
  type SelfHostSwitch,
} from '@awaitstep/ir'
import type { InstanceOwnerInviteRow, InstanceOwnerRow, InstanceSettingsRow } from '@awaitstep/db'
import type { Context } from 'hono'
import type { AppEnv } from '../types.js'
import { DEFAULT_REGISTRY_URL } from '@awaitstep/storage'
import { appliedSwitches } from '../lib/instance-rules.js'
import { createLogger } from '../lib/logger.js'
import { recordInstanceAudit } from '../lib/audit.js'

const log = createLogger('instance-settings')

// Instance settings of a self-hosted install: session only (the router's
// requireSessionAuth), instance owners only. Each statement checks the
// requester is an owner in its own WHERE; a null answer is the refusal.

export const OWNERS_ONLY = 'Only instance owners can do this'
const NOT_HERE = 'Instance settings aren’t available here'
const NO_INVITE = 'No invite is open for that address'
const NOT_AN_OWNER = 'That person isn’t an instance owner'
const NEEDS_OAUTH =
  'Pasted API tokens are the only way to connect Cloudflare here. Set up Cloudflare OAuth first.'
const OWN_SECOND_STEP_FIRST =
  'Add a passkey or an authenticator app to your own account first, in Account → Security.'
const OFF_AT_STARTUP = 'Switched off in this install’s configuration'

const NO_PROVIDERS = { github: false, google: false, emailLink: false }

const changeSchema = z
  .object({
    signups: z.enum(['open', 'invited']),
    allowedDomains: z.array(z.string().max(260)).max(200),
    orgCreation: z.enum(['anyone', 'owners']),
    requireSecondStep: z.boolean(),
    disabledFeatures: z.array(z.enum(SELF_HOST_SWITCHES)),
    auditLog: z.boolean(),
    // Null goes back to the registry the install is configured with.
    registryUrl: z
      .string()
      .max(MAX_REGISTRY_URL_LENGTH + 100)
      .nullable(),
    setupDone: z.literal(true),
  })
  .partial()
  .strict()

const ownerSchema = z.object({ email: z.string().trim().email().max(320) })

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
    owners: row.owners,
    lockedSwitches: lockedSwitches(c),
    defaultRegistryUrl: c.get('remoteNodeRegistry')?.defaultBaseUrl ?? DEFAULT_REGISTRY_URL,
  }
}

function ownerOf(row: InstanceOwnerRow, viewer: string): InstanceOwner {
  return { id: row.id, name: row.name, email: row.email, image: row.image, you: row.id === viewer }
}

function inviteOf(row: InstanceOwnerInviteRow): InstanceOwnerInvite {
  return { email: row.email, invitedAt: row.createdAt, expiresAt: row.expiresAt }
}

export const instanceSettings = new Hono<AppEnv>()

// A hosted service has no instance settings: nothing below exists there.
instanceSettings.use('*', async (c, next) => {
  if (!c.get('instanceRules').enabled) return c.json({ error: NOT_HERE }, 403)
  return next()
})

instanceSettings.get('/settings', async (c) => {
  const row = await c.get('db').getInstanceSettings(c.get('userId'))
  if (!row) return c.json({ error: OWNERS_ONLY }, 403)
  return c.json(settingsBody(c, row))
})

instanceSettings.get('/features', async (c) => {
  const row = await c.get('db').getInstanceSettings(c.get('userId'))
  if (!row) return c.json({ error: OWNERS_ONLY }, 403)
  return c.json(featuresBody(c, row))
})

instanceSettings.patch('/settings', zValidator('json', changeSchema), async (c) => {
  const change = c.req.valid('json')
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
  const row = await c.get('db').updateInstanceSettings(c.get('userId'), {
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
    ...(change.setupDone && { setupDone: true }),
  })
  if (!row) {
    // The statement refuses both; the session says which to tell an owner.
    return change.requireSecondStep === true && c.get('user')?.instanceOwner
      ? c.json({ error: OWN_SECOND_STEP_FIRST }, 400)
      : c.json({ error: OWNERS_ONLY }, 403)
  }
  c.get('instanceRules').clear()
  await recordInstanceAudit(c.get('db'), {
    userId: c.get('userId'),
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

instanceSettings.get('/owners', async (c) => {
  const userId = c.get('userId')
  const rows = await c.get('db').listInstanceOwners(userId)
  if (!rows) return c.json({ error: OWNERS_ONLY }, 403)
  const body: ApiInstanceOwners = {
    owners: rows.owners.map((row) => ownerOf(row, userId)),
    invites: rows.invites.map(inviteOf),
  }
  return c.json(body)
})

instanceSettings.post('/owners', zValidator('json', ownerSchema), async (c) => {
  // The session's word is only for telling the two refusals apart; the
  // statement itself checks the requester again.
  if (!c.get('user')?.instanceOwner) return c.json({ error: OWNERS_ONLY }, 403)
  const userId = c.get('userId')
  // An address no account has proven is invited: its first such sign-in
  // makes that account an owner, past invite-only sign-ups and the domain list.
  const added = await c
    .get('db')
    .addInstanceOwner(userId, c.req.valid('json').email, OWNER_INVITE_TTL_MS)
  if (!added) return c.json({ error: OWNERS_ONLY }, 403)
  if ('owner' in added) {
    await recordInstanceAudit(c.get('db'), {
      userId,
      event: 'instance.owner_add',
      facts: { name: added.owner.name || someoneAt(added.owner.email) },
      ip: c.get('clientIp'),
    })
    const body: ApiAddInstanceOwner = { owner: ownerOf(added.owner, userId) }
    return c.json(body, 201)
  }
  const invite = inviteOf(added.invite)
  await recordInstanceAudit(c.get('db'), {
    userId,
    event: 'instance.owner_invite',
    facts: { name: someoneAt(invite.email) },
    ip: c.get('clientIp'),
  })
  const body: ApiAddInstanceOwner = { invite, emailed: await mailOwnerInvite(c, invite) }
  return c.json(body, 201)
})

/**
 * Tells the invited address, from the same hourly budget as org invitations.
 * The invite is saved either way: past the budget, without a mail service or
 * when the send fails, the owner is told it wasn't emailed.
 */
async function mailOwnerInvite(c: Context<AppEnv>, invite: InstanceOwnerInvite): Promise<boolean> {
  const emails = c.get('emails')
  const user = c.get('user')
  if (!emails || !c.get('emailBudget')?.take(c.get('userId'), 1)) return false
  try {
    return await emails.sendOwnerInvite({
      to: invite.email,
      inviterName: user?.name || user?.email || 'An instance owner',
      expiresAt: invite.expiresAt,
    })
  } catch (err) {
    log.error('Failed to email an owner invite', {
      error: err instanceof Error ? err.message : String(err),
    })
    return false
  }
}

instanceSettings.delete('/owner-invites/:email', async (c) => {
  if (!c.get('user')?.instanceOwner) return c.json({ error: OWNERS_ONLY }, 403)
  const email = c.req.param('email')
  const removed = await c.get('db').removeInstanceOwnerInvite(c.get('userId'), email)
  if (!removed) return c.json({ error: NO_INVITE }, 404)
  await recordInstanceAudit(c.get('db'), {
    userId: c.get('userId'),
    event: 'instance.owner_invite_withdraw',
    facts: { name: someoneAt(email.toLowerCase()) },
    ip: c.get('clientIp'),
  })
  return c.json({ ok: true })
})

instanceSettings.delete('/owners/:userId', async (c) => {
  if (!c.get('user')?.instanceOwner) return c.json({ error: OWNERS_ONLY }, 403)
  const userId = c.get('userId')
  const targetId = c.req.param('userId')
  const removed = await c.get('db').removeInstanceOwner(userId, targetId)
  if (removed) {
    await recordInstanceAudit(c.get('db'), {
      userId,
      event: 'instance.owner_remove',
      facts: { name: removed.name || 'someone' },
      ip: c.get('clientIp'),
    })
    return c.json({ ok: true })
  }
  // Only the requester can be the last owner: anyone else they name is
  // either not an owner or was removed already.
  return targetId === userId
    ? c.json({ error: LAST_INSTANCE_OWNER }, 409)
    : c.json({ error: NOT_AN_OWNER }, 404)
})
