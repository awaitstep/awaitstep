import { describe, expect, it } from 'vitest'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { handleOAuthUserInfo } from 'better-auth/oauth2'
import {
  EMAIL_UNVERIFIED,
  LAST_INSTANCE_OWNER,
  ORG_CREATION_OFF,
  SECOND_STEP_SETUP_REQUIRED,
  SIGNUPS_OFF,
} from '@awaitstep/ir'
import { createAuth } from '../auth/config.js'
import { createInstanceRules, type InstanceRulesOptions } from '../lib/instance-rules.js'
import { createSqliteApp, type SqliteApp } from './sqlite-app.js'

// The install's rules as better-auth enforces them, on the real database:
// who may create an account, who may sign in, who owns the install.

const BASE = 'http://localhost:8080'

function setup(
  options: InstanceRulesOptions = {},
  // As an entry wires it: the app is handed the rules and its switches.
  app?: Pick<NonNullable<Parameters<typeof createSqliteApp>[0]>, 'disabledFeatures'>,
) {
  const h = createSqliteApp(app && { instance: options, ...app })
  const rules = h.rules ?? createInstanceRules(h.adapter, options)
  let token = ''
  const mailed: string[] = []
  // Mail goes out after the answer; the helpers wait for it before looking.
  const background: Promise<unknown>[] = []
  let mail = async (data: { email: string; token: string }) => {
    token = data.token
    mailed.push(data.email)
  }
  const auth = createAuth({
    baseURL: BASE,
    secret: 'x'.repeat(40),
    database: drizzleAdapter(h.db, { provider: 'sqlite', schema: h.schema }),
    rateLimit: false,
    instance: rules.auth,
    onSessionCreated: (session) => rules.signedIn(session.userId),
    deleteUserProblem: (userId) => rules.deleteProblem(userId),
    sendMagicLink: (data) => mail(data),
    runInBackground: (task) => {
      background.push(task)
    },
  })

  /** The answer, alone: background work may still be running. */
  const answer = (path: string, body: unknown, cookie?: string) =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
        body: JSON.stringify(body),
      }),
    )

  const post = async (path: string, body: unknown, cookie?: string) => {
    const res = await answer(path, body, cookie)
    await Promise.all(background.splice(0))
    return res
  }

  /** Swaps how mail goes out, e.g. for one that never finishes. */
  const mailWith = (send: typeof mail) => {
    mail = send
  }

  /** The email-link flow end to end: the request for a link, then the link. */
  async function signIn(email: string) {
    token = ''
    const asked = await post('/sign-in/magic-link', { email })
    if (!token) return { asked, verified: null, cookie: '' }
    const verified = await auth.handler(
      new Request(
        `${BASE}/api/auth/magic-link/verify?token=${token}&callbackURL=/&errorCallbackURL=/sign-in`,
      ),
    )
    const cookie = verified.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .filter((c) => c.includes('session_token'))
      .join('; ')
    return { asked, verified, cookie }
  }

  /** Opens the last link mailed, whoever asked for it. */
  async function openLastLink() {
    const verified = await auth.handler(
      new Request(
        `${BASE}/api/auth/magic-link/verify?token=${token}&callbackURL=/&errorCallbackURL=/sign-in`,
      ),
    )
    return { verified }
  }

  const owners = async () =>
    (await h.db.select().from(h.schema.user)).filter((u) => u.instanceOwner).map((u) => u.email)
  const accounts = async () => (await h.db.select().from(h.schema.user)).map((u) => u.email)

  return { h, rules, auth, answer, post, signIn, openLastLink, owners, accounts, mailed, mailWith }
}

async function change(
  h: SqliteApp,
  owner: string,
  patch: Parameters<SqliteApp['adapter']['updateInstanceSettings']>[1],
) {
  const [row] = (await h.db.select().from(h.schema.user)).filter((u) => u.email === owner)
  expect(await h.adapter.updateInstanceSettings(row!.id, patch)).not.toBeNull()
}

describe('who owns the install', () => {
  it('is the first account, and nobody after it', async () => {
    const t = setup()
    expect((await t.signIn('first@acme.test')).cookie).toBeTruthy()
    expect((await t.signIn('second@acme.test')).cookie).toBeTruthy()
    expect(await t.owners()).toEqual(['first@acme.test'])
  })

  it('is the oldest account on an install that had accounts before owners existed', async () => {
    const t = setup()
    await t.h.seed.person('u-old', 'Old', 'old@acme.test', {
      createdAt: '2025-01-01T00:00:00.000Z',
    })
    await t.h.seed.person('u-new', 'New', 'new@acme.test', {
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    await t.signIn('new@acme.test')
    expect(await t.owners()).toEqual(['old@acme.test'])
  })

  it('is only the named addresses when INSTANCE_OWNER_EMAIL names any', async () => {
    const t = setup({ ownerEmails: ['boss@acme.test'] })
    await t.signIn('first@acme.test')
    expect(await t.owners()).toEqual([])
    await t.signIn('Boss@acme.test')
    expect(await t.owners()).toEqual(['boss@acme.test'])
  })

  it('is nobody where instance settings are switched off', async () => {
    const t = setup({ enabled: false })
    await t.signIn('first@acme.test')
    expect(await t.owners()).toEqual([])
  })

  it('is nobody, and no rule applies, once the app is started with instance settings off', async () => {
    // The entry builds the rules before it knows its switches; the app turns them off.
    const t = setup({}, { disabledFeatures: ['instance.settings'] })
    await t.h.db
      .update(t.h.schema.instanceSettings)
      .set({ signups: 'invited', allowedDomains: '["acme.test"]' })
    expect((await t.h.adapter.getInstanceRules())?.signups).toBe('invited')
    const { verified } = await t.signIn('first@other.io')
    expect(verified?.headers.get('location')).not.toContain('error=')
    expect(await t.accounts()).toEqual(['first@other.io'])
    expect(await t.owners()).toEqual([])
  })

  it('can’t delete their account while they are the only owner', async () => {
    const t = setup()
    const { cookie } = await t.signIn('first@acme.test')
    const res = await t.post('/delete-user', {}, cookie)
    expect(res.status).toBe(409)
    expect(JSON.stringify(await res.json())).toContain(LAST_INSTANCE_OWNER)
    expect(await t.accounts()).toEqual(['first@acme.test'])
  })
})

describe('a sign-in link request', () => {
  it('is answered before the link is mailed', async () => {
    const t = setup()
    let release = () => {}
    t.mailWith(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const asked = await t.answer('/sign-in/magic-link', { email: 'slow@acme.test' })
    expect(asked.status).toBe(200)
    release()
  })
})

describe('invited people only', () => {
  async function inviteOnly() {
    const t = setup()
    await t.signIn('owner@acme.test')
    await change(t.h, 'owner@acme.test', { signups: 'invited' })
    t.rules.clear()
    return t
  }

  it('mails no link to a new address, and answers as if it had', async () => {
    const t = await inviteOnly()
    const { asked, cookie } = await t.signIn('stranger@else.test')
    // The same answer as a sent link: the page tells nobody who has an account.
    expect(asked.status).toBe(200)
    expect(await asked.json()).toEqual({ status: true })
    expect(t.mailed).not.toContain('stranger@else.test')
    expect(cookie).toBe('')
    expect(await t.accounts()).toEqual(['owner@acme.test'])
  })

  it('refuses a link mailed before sign-ups closed, and says why', async () => {
    const t = setup()
    await t.signIn('owner@acme.test')
    await t.post('/sign-in/magic-link', { email: 'stranger@else.test' })
    await change(t.h, 'owner@acme.test', { signups: 'invited' })
    t.rules.clear()
    const sent = t.mailed.at(-1)
    expect(sent).toBe('stranger@else.test')
    const { verified } = await t.openLastLink()
    expect(verified.status).toBe(302)
    expect(verified.headers.get('location')).toBe(`${BASE}/sign-in?error=signups_off`)
    expect(await t.accounts()).toEqual(['owner@acme.test'])
  })

  it.each([
    ['an address with an account', 'member@else.test', true],
    ['an invited address', 'guest@else.test', true],
    ['an owner named in the configuration', 'boss@else.test', true],
    ['an address with neither', 'stranger@else.test', false],
  ])('mails a link to %s: %s', async (_case, email, mailed) => {
    const t = setup({ ownerEmails: ['boss@else.test'] })
    await t.signIn('owner@acme.test')
    await t.signIn('member@else.test')
    await t.h.db.update(t.h.schema.user).set({ instanceOwner: true })
    await change(t.h, 'owner@acme.test', { signups: 'invited' })
    t.rules.clear()
    const [owner] = await t.h.db.select().from(t.h.schema.user)
    await t.h.seed.org('org-acme', 'Acme', 'acme')
    await t.h.db.insert(t.h.schema.invitation).values({
      id: 'inv-1',
      email: 'Guest@else.test',
      inviterId: owner!.id,
      organizationId: 'org-acme',
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      createdAt: new Date().toISOString(),
    })
    const asked = await t.post('/sign-in/magic-link', { email })
    expect(asked.status).toBe(200)
    expect(t.mailed.includes(email)).toBe(mailed)
  })

  it('refuses a provider sign-up the same way, and a call with the reason itself', async () => {
    const t = await inviteOnly()
    const c = { context: await t.auth.$context, path: '/sign-in/social' }
    await expect(
      handleOAuthUserInfo(
        c as never,
        {
          userInfo: { id: 'g-1', email: 'stranger@else.test', emailVerified: true, name: 'S' },
          account: { providerId: 'google', accountId: 'g-1' },
          callbackURL: '/',
        } as never,
      ),
    ).rejects.toMatchObject({ body: { message: SIGNUPS_OFF } })
    expect(await t.accounts()).toEqual(['owner@acme.test'])
  })

  it('lets an invited address create its account', async () => {
    const t = await inviteOnly()
    const [owner] = await t.h.db.select().from(t.h.schema.user)
    await t.h.seed.org('org-acme', 'Acme', 'acme')
    await t.h.db.insert(t.h.schema.invitation).values({
      id: 'inv-1',
      email: 'Guest@else.test',
      inviterId: owner!.id,
      organizationId: 'org-acme',
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      createdAt: new Date().toISOString(),
    })
    expect((await t.signIn('guest@else.test')).cookie).toBeTruthy()
  })

  it('still signs in everyone who has an account', async () => {
    const t = setup()
    await t.signIn('owner@acme.test')
    await t.signIn('member@else.test')
    await change(t.h, 'owner@acme.test', { signups: 'invited' })
    t.rules.clear()
    expect((await t.signIn('member@else.test')).cookie).toBeTruthy()
  })
})

describe('allowed email domains', () => {
  async function acmeOnly() {
    const t = setup()
    await t.signIn('owner@outside.test')
    await t.signIn('old@else.test')
    await change(t.h, 'owner@outside.test', { allowedDomains: ['acme.test'] })
    t.rules.clear()
    t.mailed.length = 0
    return t
  }

  it('mails no link to an address outside them, account or not, and answers as if it had', async () => {
    const t = await acmeOnly()
    for (const email of ['stranger@else.test', 'old@else.test', 'new@acme.test']) {
      const { asked } = await t.signIn(email)
      // One answer for every address: it says nothing about the domain list or owners.
      expect(asked.status, email).toBe(200)
      expect(await asked.json(), email).toEqual({ status: true })
    }
    expect(t.mailed).toEqual(['new@acme.test'])
  })

  it('lets an address inside them sign up', async () => {
    const t = await acmeOnly()
    expect((await t.signIn('new@acme.test')).cookie).toBeTruthy()
  })

  it('never locks out an owner whose address is outside them', async () => {
    const t = await acmeOnly()
    expect((await t.signIn('owner@outside.test')).cookie).toBeTruthy()
  })
})

describe('an owner invite', () => {
  /** Invite-only, acme.test only, and `boss@globex.test` invited to own the install. */
  async function invited(ttlMs = 60_000) {
    const t = setup()
    await t.signIn('owner@acme.test')
    await change(t.h, 'owner@acme.test', { signups: 'invited', allowedDomains: ['acme.test'] })
    const [owner] = (await t.h.db.select().from(t.h.schema.user)).filter(
      (u) => u.email === 'owner@acme.test',
    )
    const added = await t.h.adapter.addInstanceOwner(owner!.id, 'Boss@Globex.test', ttlMs)
    expect(added).toMatchObject({ invite: { email: 'boss@globex.test' } })
    t.rules.clear()
    t.mailed.length = 0
    return { ...t, ownerId: owner!.id }
  }

  it('mails a link past invite-only sign-ups and the domain list, and makes an owner of it', async () => {
    const t = await invited()
    const { cookie } = await t.signIn('boss@globex.test')
    expect(t.mailed).toEqual(['boss@globex.test'])
    expect(cookie).toBeTruthy()
    expect(await t.owners()).toEqual(['owner@acme.test', 'boss@globex.test'])
    // Used once: it no longer lists, and lets nobody else in by that address.
    expect((await t.h.adapter.listInstanceOwners(t.ownerId))?.invites).toEqual([])
  })

  it('puts the new owner in every organization’s log', async () => {
    const t = await invited()
    await t.h.seed.org('org-acme', 'Acme', 'acme')
    await t.h.seed.org('org-globex', 'Globex', 'globex')
    await t.signIn('boss@globex.test')
    const rows = (await t.h.db.select().from(t.h.schema.auditEvents)).filter(
      (r) => r.event === 'instance.owner_join',
    )
    expect(rows.map((r) => r.organizationId).sort()).toEqual(['org-acme', 'org-globex'])
    expect(rows[0]!.detail).toBe('By an owner invite · Dashboard')
  })

  it('lets nobody in once withdrawn', async () => {
    const t = await invited()
    expect(await t.h.adapter.removeInstanceOwnerInvite(t.ownerId, 'BOSS@globex.test')).toBe(true)
    t.rules.clear()
    const { cookie } = await t.signIn('boss@globex.test')
    expect(t.mailed).toEqual([])
    expect(cookie).toBe('')
    expect(await t.accounts()).toEqual(['owner@acme.test'])
  })

  it('lets nobody in once expired', async () => {
    const t = await invited(-1)
    const { cookie } = await t.signIn('boss@globex.test')
    expect(cookie).toBe('')
    expect(await t.owners()).toEqual(['owner@acme.test'])
  })

  it('gives no unverified provider address the invite', async () => {
    const t = await invited()
    expect(await t.rules.auth.signUpProblem('boss@globex.test', false)).toBe(EMAIL_UNVERIFIED)
    expect(await t.rules.auth.signUpProblem('boss@globex.test', true)).toBeNull()
  })

  it('makes an existing account with an unverified address an owner only once it is proven', async () => {
    const t = setup()
    await t.signIn('owner@acme.test')
    await t.h.seed.person('u-late', 'Late', 'late@acme.test', { emailVerified: false })
    const [owner] = (await t.h.db.select().from(t.h.schema.user)).filter(
      (u) => u.email === 'owner@acme.test',
    )
    const added = await t.h.adapter.addInstanceOwner(owner!.id, 'late@acme.test', 60_000)
    expect(added).toHaveProperty('invite')
    expect(await t.h.adapter.acceptInstanceOwnerInvite('u-late')).toBe(false)
    // The email link proves the address, and the same sign-in uses the invite.
    await t.signIn('late@acme.test')
    expect(await t.owners()).toEqual(['owner@acme.test', 'late@acme.test'])
  })
})

describe('who can create organizations', () => {
  it('is only owners once the rule says so', async () => {
    const t = setup()
    await t.signIn('owner@acme.test')
    const member = await t.signIn('member@acme.test')
    await change(t.h, 'owner@acme.test', { orgCreation: 'owners' })
    t.rules.clear()
    // A new session carries the owner flag the claim set after the first one was made.
    const ownerAgain = await t.signIn('owner@acme.test')
    const refused = await t.post(
      '/organization/create',
      { name: 'Mine', slug: 'mine' },
      member.cookie,
    )
    expect(refused.status).toBe(403)
    expect((await refused.json()).message).toBe(ORG_CREATION_OFF)
    const made = await t.post(
      '/organization/create',
      { name: 'Ours', slug: 'ours' },
      ownerAgain.cookie,
    )
    expect(made.status).toBe(200)
  })

  it('waits, like every organization change, for a required second step', async () => {
    const t = setup()
    const owner = await t.signIn('owner@acme.test')
    // Set in the table: an owner with no second step can't require one.
    await t.h.db.update(t.h.schema.instanceSettings).set({ requireSecondStep: true })
    t.rules.clear()
    const refused = await t.post(
      '/organization/create',
      { name: 'Mine', slug: 'mine' },
      owner.cookie,
    )
    expect(refused.status).toBe(403)
    expect((await refused.json()).code).toBe(SECOND_STEP_SETUP_REQUIRED)
    // The shell's list of organizations still loads.
    const list = await t.auth.handler(
      new Request(`${BASE}/api/auth/organization/list`, { headers: { cookie: owner.cookie } }),
    )
    expect(list.status).toBe(200)
  })
})

describe('an address a provider has not verified', () => {
  it('earns no named-owner pass, no invitation pass and no place on the domain list', async () => {
    const t = setup({ ownerEmails: ['boss@acme.test'] })
    const { signUpProblem, signInProblem } = t.rules.auth
    // An open instance takes it like any other sign-up.
    expect(await signUpProblem('boss@acme.test', false)).toBeNull()
    await t.h.db.update(t.h.schema.instanceSettings).set({ allowedDomains: '["acme.test"]' })
    t.rules.clear()
    expect(await signUpProblem('boss@acme.test', false)).toBe(EMAIL_UNVERIFIED)
    expect(await signUpProblem('new@acme.test', false)).toBe(EMAIL_UNVERIFIED)
    expect(await signUpProblem('new@acme.test', true)).toBeNull()
    expect(await signInProblem({ email: 'boss@acme.test', emailVerified: false })).toBe(
      EMAIL_UNVERIFIED,
    )
    expect(await signInProblem({ email: 'boss@acme.test', emailVerified: true })).toBeNull()
    await t.h.db
      .update(t.h.schema.instanceSettings)
      .set({ allowedDomains: '[]', signups: 'invited' })
    t.rules.clear()
    expect(await signUpProblem('new@acme.test', false)).toBe(EMAIL_UNVERIFIED)
  })
})
