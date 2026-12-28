import { Hono } from 'hono'
import { z } from 'zod'
import {
  SECOND_STEP_SETUP_MESSAGE,
  SECOND_STEP_SETUP_REQUIRED,
  SIGN_IN_PROVIDERS,
  deleteBlockedReason,
  describeUserAgent,
  maskIp,
  type AccountProviders,
  type AccountSession,
  type AccountProfile,
  type AccountSignIn,
  type SecondStep,
  type SignInMethod,
} from '@awaitstep/ir'
import type { AccountSessionRow } from '@awaitstep/db'
import { PHOTO_RULE } from '@awaitstep/storage'
import type { AppEnv } from '../types.js'
import { cleanName, organizationNameProblem, personNameProblem } from '../lib/names.js'
import { zValidator } from '../lib/validation.js'
import { parseOrgRole } from '../lib/org-role.js'
import { recordAudit, recordPersonAudit } from '../lib/audit.js'
import { keysEnded } from '../lib/ended-keys.js'
import { imageBodyLimit, readImageUpload } from '../lib/image-upload.js'
import { IMAGE_RACE, clearOwnerImage, saveOwnerImage } from '../lib/images.js'

// Your account (B10): the person's own rows, the same in every organization.
// Session only (the router's requireSessionAuth); no organization in the
// address. The name goes through better-auth's update-user, providers
// through its link/unlink, deletion through its delete-user — each guarded
// in auth/config.ts. The photo is uploaded here (`PUT /photo`): the hook
// refuses one through update-user.

const KEEP_AN_OWNER = 'Make someone else an owner first'

/** Who has no way in when the instance turns nothing on: never listed. */
const NO_PROVIDERS: AccountProviders = { github: false, google: false, emailLink: false }

function signInMethods(
  providers: AccountProviders,
  linked: { id: string; providerId: string; connectedAt: string }[],
): SignInMethod[] {
  const methods: SignInMethod[] = SIGN_IN_PROVIDERS.filter(
    (provider) => providers[provider] || linked.some((l) => l.providerId === provider),
  ).map((provider) => {
    const link = linked.find((l) => l.providerId === provider)
    return {
      provider,
      connected: Boolean(link),
      connectedAt: link?.connectedAt ?? null,
      accountId: link?.id ?? null,
    }
  })
  if (providers.emailLink) {
    methods.push({ provider: 'email', connected: true, connectedAt: null, accountId: null })
  }
  return methods
}

function sessionOf(row: AccountSessionRow): AccountSession {
  return {
    id: row.id,
    ...describeUserAgent(row.userAgent),
    ip: maskIp(row.ipAddress),
    signedInAt: row.createdAt,
    activeAt: row.updatedAt,
    current: row.current,
  }
}

export const account = new Hono<AppEnv>()

/** Your account › Profile: the person, their organizations and why Delete is off. */
account.get('/page/profile', async (c) => {
  const row = await c.get('db').getAccountProfile(c.get('userId'))
  if (!row) return c.json({ error: 'Not found' }, 404)
  const body: AccountProfile = {
    person: row.person,
    orgs: row.orgs.map((org) => ({ ...org, role: parseOrgRole(org.role) })),
    deleteBlockedReason: deleteBlockedReason(
      row.orgs.filter((org) => org.onlyOwner).map((org) => org.name),
    ),
  }
  return c.json(body)
})

/** Your account › Sign-in methods: the ways in the instance turns on, and which are linked. */
account.get('/page/sign-in', async (c) => {
  const providers = c.get('accountProviders') ?? NO_PROVIDERS
  const row = await c.get('db').getSignInLinks(c.get('userId'))
  if (!row) return c.json({ error: 'Not found' }, 404)
  const body: AccountSignIn = {
    email: row.email,
    methods: signInMethods(providers, row.providers),
    providers,
  }
  return c.json(body)
})

/** The authenticator app and passkeys: Your account's section and the welcome step. */
account.get('/page/second-step', async (c) => {
  const row = await c.get('db').getSecondStep(c.get('userId'))
  if (!row) return c.json({ error: 'Not found' }, 404)
  const body: SecondStep = row
  return c.json(body)
})

// Whether the instance wants this person to add a second step before
// anything else: what the signed-in layout asks when the rule is on.
account.get('/second-step-setup', async (c) => {
  const user = c.get('user')
  const required = user ? await c.get('policy').access.secondStepMissing(user) : false
  return c.json({ required })
})

/** The first-run screens (/welcome) are done: stamped once, the same answer on a repeat. */
account.post('/onboarding/complete', async (c) => {
  const onboardedAt = await c.get('db').completeOnboarding(c.get('userId'))
  if (!onboardedAt) return c.json({ error: 'Not found' }, 404)
  return c.json({ onboardedAt })
})

const firstPlaceSchema = z.object({ name: z.string(), organizationName: z.string() })

/**
 * The end of the first-run screens for someone nobody invited: saves their
 * name, makes what they start in and marks them through, all or nothing. A
 * repeat makes nothing and answers where the first one led.
 */
account.post('/onboarding/organization', zValidator('json', firstPlaceSchema), async (c) => {
  const body = c.req.valid('json')
  const userName = cleanName(body.name)
  const organizationName = cleanName(body.organizationName)
  const badName = personNameProblem(userName)
  if (badName) return c.json({ error: badName, field: 'name' }, 400)
  const badOrganization = organizationNameProblem(organizationName)
  if (badOrganization) return c.json({ error: badOrganization, field: 'organizationName' }, 400)

  const { access } = c.get('policy')
  const user = c.get('user')!
  // The rest of `/account` answers someone still to add a second step; making an organization waits for it.
  if (await access.secondStepMissing(user)) {
    return c.json({ error: SECOND_STEP_SETUP_MESSAGE, code: SECOND_STEP_SETUP_REQUIRED }, 403)
  }
  const problem = await access.createOrganizationProblem(user)
  if (problem) return c.json({ error: problem }, 403)

  const { created, place } = await c.get('makeFirstPlace')(c.get('db'), {
    userId: user.id,
    userName,
    organizationName,
  })
  return c.json({ place }, created ? 201 : 200)
})

/** Leave an organization, with every row of theirs in it, as one unit. The only owner can't. */
account.post('/orgs/:orgId/leave', async (c) => {
  const db = c.get('db')
  const userId = c.get('userId')
  const organizationId = c.req.param('orgId')
  // The unit takes only a member's row, refuses the only owner in its WHERE
  // and names the organization left; when it removed nothing, read back
  // whether they were never in it or are its only owner.
  const left = await db.removeOrgMember(organizationId, userId, { callerIsOwner: true })
  if (!left) {
    return (await db.getOrgRole(organizationId, userId)) === null
      ? c.json({ error: 'Not found' }, 404)
      : c.json({ error: KEEP_AN_OWNER }, 409)
  }
  await recordAudit(
    c,
    {
      event: 'member.leave',
      facts: { name: left.organizationName ?? organizationId },
      organizationId,
    },
    ...(await keysEnded(c, organizationId, left.endedKeys, 'Its creator left')),
  )
  return c.json({ ok: true })
})

account.get('/sessions', async (c) => {
  const rows = await c
    .get('db')
    .listAccountSessions(c.get('userId'), c.get('session')!.id, new Date())
  return c.json({ data: rows.map(sessionOf) })
})

/** Signs out every other session (`?scope=others`). */
account.delete('/sessions', async (c) => {
  if (c.req.query('scope') !== 'others') {
    return c.json({ error: 'Name a session, or pass scope=others' }, 400)
  }
  const count = await c.get('db').revokeOtherAccountSessions(c.get('userId'), c.get('session')!.id)
  if (count > 0) await recordPersonAudit(c, 'session.revoke', { name: '', count })
  return c.json({ count })
})

account.delete('/sessions/:id', async (c) => {
  const currentId = c.get('session')!.id
  const sessionId = c.req.param('id')
  if (sessionId === currentId) {
    return c.json({ error: 'This is the session you are using: sign out instead' }, 400)
  }
  const gone = await c.get('db').revokeAccountSession(c.get('userId'), sessionId, currentId)
  if (!gone) return c.json({ error: 'Not found' }, 404)
  await recordPersonAudit(c, 'session.revoke', { name: '', count: 1 })
  return c.json({ ok: true })
})

/** Download JSON: the person's own rows, nothing their organizations own. */
// A POST: it writes audit rows and spends a budget, so a cross-site navigation must not trigger it.
account.post('/export', async (c) => {
  const db = c.get('db')
  const userId = c.get('userId')
  const providers = c.get('accountProviders') ?? NO_PROVIDERS
  const row = await db.exportAccount(userId, c.get('session')!.id, new Date())
  if (!row) return c.json({ error: 'Not found' }, 404)
  await recordPersonAudit(c, 'account.export', { name: '' })
  return c.json({
    exportedAt: new Date().toISOString(),
    profile: { name: row.name, email: row.email, photo: row.photo },
    signInMethods: signInMethods(providers, row.providers),
    sessions: row.sessions.map(sessionOf),
    memberships: row.memberships.map((m) => ({ ...m, role: parseOrgRole(m.role) })),
  })
})

/** Uploads the profile photo: the image as the body. Answers its path. */
account.put('/photo', imageBodyLimit(PHOTO_RULE, 'image'), async (c) => {
  const upload = await readImageUpload(c, PHOTO_RULE)
  if ('problem' in upload) return c.json({ error: upload.problem, field: 'image' }, 400)
  const owner = { kind: 'user' as const, id: c.get('userId') }
  const image = await saveOwnerImage(
    c.get('db'),
    c.get('imageStore'),
    owner,
    upload.bytes,
    upload.info,
  )
  if (!image) return c.json({ error: IMAGE_RACE }, 409)
  return c.json({ image })
})

/** Removes the profile photo: the initials show instead. */
account.delete('/photo', async (c) => {
  await clearOwnerImage(c.get('db'), c.get('imageStore'), { kind: 'user', id: c.get('userId') })
  return c.json({ image: null })
})
