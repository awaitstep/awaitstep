import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every test opens its own Postgres; under a parallel `pnpm test` that can run
// past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { eq } from 'drizzle-orm'
import { isUniqueViolation } from '../db-errors.js'
import {
  type Harness,
  NOW,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// Your account (B10) on every driver, over the shared seed: Ama owns Acme
// alone (Ben is its admin) and is a plain member of Globex (Cleo owns it);
// Acme has Project 101 (Sales, Ops) and Project 202.

const FUTURE = '2026-11-28T12:00:00.000Z'
const PAST = '2026-10-27T12:00:00.000Z'

async function addSessionsAndAccounts(h: Harness) {
  const s = h.schema
  const session = (id: string, userId: string, updatedAt: string, expiresAt = FUTURE) => ({
    id,
    userId,
    token: `token-${id}`,
    expiresAt,
    createdAt: T0,
    updatedAt,
    ipAddress: '81.2.69.160',
    userAgent: 'curl/8.7.1',
  })
  await h.db
    .insert(s.session)
    .values([
      session('s-here', 'u-ama', '2026-10-28T09:00:00.000Z'),
      session('s-phone', 'u-ama', '2026-10-28T11:00:00.000Z'),
      session('s-laptop', 'u-ama', '2026-10-28T10:00:00.000Z'),
      session('s-old', 'u-ama', '2026-10-20T10:00:00.000Z', PAST),
      session('s-ben', 'u-ben', '2026-10-28T11:30:00.000Z'),
    ])
  const account = (id: string, userId: string, providerId: string, createdAt: string) => ({
    id,
    accountId: `${providerId}-${userId}`,
    providerId,
    userId,
    createdAt,
    updatedAt: createdAt,
  })
  await h.db
    .insert(s.account)
    .values([
      account('a-gh', 'u-ama', 'github', '2026-10-21T00:00:00.000Z'),
      account('a-cred', 'u-ama', 'credential', '2026-10-21T00:00:00.000Z'),
      account('a-ben', 'u-ben', 'google', '2026-10-22T00:00:00.000Z'),
    ])
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('account on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await addSessionsAndAccounts(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  describe('completeOnboarding', () => {
    it('stamps the person once and answers the first stamp on a repeat', async () => {
      const first = await h.adapter.completeOnboarding(
        'u-ama',
        new Date('2026-11-29T10:00:00.000Z'),
      )
      const again = await h.adapter.completeOnboarding(
        'u-ama',
        new Date('2026-11-30T10:00:00.000Z'),
      )

      expect(first).toBe('2026-11-29T10:00:00.000Z')
      expect(again).toBe(first)
      const [ben] = await h.db
        .select({ onboardedAt: h.schema.user.onboardedAt })
        .from(h.schema.user)
        .where(eq(h.schema.user.id, 'u-ben'))
      expect(ben.onboardedAt).toBeNull()
    })

    it('answers null for no such person', async () => {
      expect(await h.adapter.completeOnboarding('u-nobody')).toBeNull()
    })
  })

  describe('createFirstPlace', () => {
    const LATER = new Date('2026-11-29T10:00:00.000Z')
    const place = (userId: string, n: number, slug = `hal-${n}`) => ({
      userId,
      userName: `Name ${n}`,
      memberId: `m-new-${n}`,
      organization: { id: `org-new-${n}`, name: 'Hal’s organization', slug },
      project: {
        id: `p-new-${n}`,
        name: 'My project',
        slug: 'my-project',
        defaultWorkspaceId: `ws-new-${n}`,
      },
    })
    const count = async (table: 'organization' | 'member' | 'projects' | 'workspaces') =>
      (await h.db.select().from(h.schema[table])).length as number

    async function newPerson(id: string) {
      await h.db.insert(h.schema.user).values({
        id,
        name: '',
        email: `${id}@example.test`,
        emailVerified: true,
        createdAt: T0,
        updatedAt: T0,
      })
    }

    it('names the person and gives them an organization, a project and its Default workspace', async () => {
      await newPerson('u-new')
      expect(await h.adapter.createFirstPlace(place('u-new', 1), LATER)).toEqual({
        created: true,
        place: { organization: 'hal-1', project: 'my-project', projectId: 'p-new-1' },
      })

      const [person] = await h.db.select().from(h.schema.user).where(eq(h.schema.user.id, 'u-new'))
      expect(person).toMatchObject({ name: 'Name 1', onboardedAt: LATER.toISOString() })
      expect(await h.adapter.getOrgRole('org-new-1', 'u-new')).toBe('owner')
      const [workspace] = await h.db
        .select()
        .from(h.schema.workspaces)
        .where(eq(h.schema.workspaces.projectId, 'p-new-1'))
      expect(workspace).toMatchObject({ slug: 'default', createdBy: 'u-new' })
    })

    it('makes one place for requests sent at the same moment, and answers it to each', async () => {
      await newPerson('u-new')
      const before = await count('organization')
      const results = await Promise.all(
        [1, 2, 3].map((n) => h.adapter.createFirstPlace(place('u-new', n), LATER)),
      )
      expect(results.filter((r) => r.created)).toHaveLength(1)
      expect(new Set(results.map((r) => r.place?.organization)).size).toBe(1)
      expect(await count('organization')).toBe(before + 1)
    })

    it('makes nothing for someone already in an organization, but ends their screens', async () => {
      const before = [await count('organization'), await count('projects')]
      await h.db
        .update(h.schema.user)
        .set({ onboardedAt: null })
        .where(eq(h.schema.user.id, 'u-ben'))
      expect(await h.adapter.createFirstPlace(place('u-ben', 1), LATER)).toEqual({
        created: false,
        place: null,
      })
      expect([await count('organization'), await count('projects')]).toEqual(before)
      expect(await h.adapter.completeOnboarding('u-ben')).toBe(LATER.toISOString())
    })

    it('writes nothing at all when the organization’s slug is taken', async () => {
      await newPerson('u-new')
      const failure = await h.adapter
        .createFirstPlace(place('u-new', 1, 'acme'), LATER)
        .catch((error: unknown) => error)
      expect(isUniqueViolation(failure)).toBe(true)
      const [person] = await h.db.select().from(h.schema.user).where(eq(h.schema.user.id, 'u-new'))
      expect(person).toMatchObject({ name: '', onboardedAt: null })
      expect(await h.adapter.listOrganizationSlugs('acm')).toEqual(['acme'])
    })
  })

  describe('your account’s pages', () => {
    it('reads Profile: the person and their organizations', async () => {
      const account = await h.adapter.getAccountProfile('u-ama')
      expect(account).toEqual({
        person: {
          id: 'u-ama',
          name: 'Ama Mensah',
          email: 'ama@acme.test',
          image: null,
          emailVerified: true,
        },
        orgs: [
          {
            id: 'org-acme',
            slug: 'acme',
            name: 'Acme',
            logo: null,
            role: 'owner',
            projectCount: 2,
            onlyOwner: true,
          },
          {
            id: 'org-globex',
            slug: 'globex',
            name: 'Globex',
            logo: null,
            role: 'member',
            projectCount: 0,
            onlyOwner: false,
          },
        ],
      })
    })

    it('reads Sign-in methods: the address and the linked providers only', async () => {
      expect(await h.adapter.getSignInLinks('u-ama')).toEqual({
        email: 'ama@acme.test',
        providers: [{ id: 'a-gh', providerId: 'github', connectedAt: '2026-10-21T00:00:00.000Z' }],
      })
    })

    it('reads the second step on its own', async () => {
      expect(await h.adapter.getSecondStep('u-ama')).toEqual({
        authenticator: false,
        passkeys: [],
      })
    })

    it('stops counting someone as the only owner once another owner joins', async () => {
      await h.db.update(h.schema.member).set({ role: 'owner' }).where(eq(h.schema.member.id, 'm-2'))
      const account = await h.adapter.getAccountProfile('u-ama')
      expect(account?.orgs.find((o) => o.id === 'org-acme')?.onlyOwner).toBe(false)
    })

    it('is null for nobody, and empty lists for someone in no organization', async () => {
      expect(await h.adapter.getAccountProfile('u-nobody')).toBeNull()
      expect(await h.adapter.getSignInLinks('u-nobody')).toBeNull()
      expect(await h.adapter.getSecondStep('u-nobody')).toBeNull()
      await h.db.insert(h.schema.user).values({
        id: 'u-new',
        name: 'New',
        email: 'new@x.test',
        emailVerified: false,
        createdAt: T0,
        updatedAt: T0,
      })
      const account = await h.adapter.getAccountProfile('u-new')
      expect(account?.orgs).toEqual([])
      expect((await h.adapter.getSignInLinks('u-new'))?.providers).toEqual([])
      expect(account?.person.emailVerified).toBe(false)
    })
  })

  describe('second step', () => {
    const passkey = (id: string, userId: string, createdAt: string, name: string | null) => ({
      id,
      userId,
      name,
      publicKey: `pk-${id}`,
      credentialID: `cred-${id}`,
      counter: 0,
      deviceType: 'multiDevice',
      backedUp: true,
      createdAt,
    })

    async function addAuthenticator(userId: string) {
      await h.db
        .insert(h.schema.twoFactor)
        .values({ id: `tf-${userId}`, userId, secret: 'enc-secret', backupCodes: 'enc-codes' })
      await h.db
        .update(h.schema.user)
        .set({ twoFactorEnabled: true })
        .where(eq(h.schema.user.id, userId))
    }

    it('lists the person’s own passkeys, oldest first, without their keys', async () => {
      await h.db
        .insert(h.schema.passkey)
        .values([
          passkey('p-2', 'u-ama', '2026-10-25T00:00:00.000Z', null),
          passkey('p-1', 'u-ama', '2026-10-24T00:00:00.000Z', 'Laptop'),
          passkey('p-ben', 'u-ben', '2026-10-23T00:00:00.000Z', 'Ben’s'),
        ])
      await addAuthenticator('u-ama')

      expect(await h.adapter.getSecondStep('u-ama')).toEqual({
        authenticator: true,
        passkeys: [
          { id: 'p-1', name: 'Laptop', createdAt: '2026-10-24T00:00:00.000Z' },
          { id: 'p-2', name: null, createdAt: '2026-10-25T00:00:00.000Z' },
        ],
      })
    })

    it('says what a session can confirm with and when it last did', async () => {
      expect(await h.adapter.getConfirmState('s-here', 'u-ama')).toEqual({
        confirmedAt: null,
        authenticator: false,
        passkey: false,
        lockedUntil: null,
      })
      await h.db
        .insert(h.schema.passkey)
        .values(passkey('p-1', 'u-ama', '2026-10-24T00:00:00.000Z', null))
      await addAuthenticator('u-ama')
      await h.adapter.markSessionConfirmed('s-here', 'u-ama', new Date('2026-10-28T09:30:00.000Z'))

      expect(await h.adapter.getConfirmState('s-here', 'u-ama')).toEqual({
        confirmedAt: '2026-10-28T09:30:00.000Z',
        authenticator: true,
        passkey: true,
        lockedUntil: null,
      })
      // Another session of the same person has not confirmed; someone else's session is not theirs.
      expect((await h.adapter.getConfirmState('s-phone', 'u-ama'))?.confirmedAt).toBeNull()
      expect(await h.adapter.getConfirmState('s-ben', 'u-ama')).toBeNull()
    })

    it('never marks someone else’s session confirmed', async () => {
      await h.adapter.markSessionConfirmed('s-ben', 'u-ama', NOW)
      expect((await h.adapter.getConfirmState('s-ben', 'u-ben'))?.confirmedAt).toBeNull()
    })

    it('takes guesses up to the allowed number in a row, then refuses until the lock ends', async () => {
      await addAuthenticator('u-ama')
      const at = new Date('2026-10-28T09:00:00.000Z')
      const guess = (now = at) => h.adapter.reserveConfirmGuess('u-ama', 3, 60_000, now)

      expect(await guess()).toEqual({ lockedUntil: null })
      expect(await guess()).toEqual({ lockedUntil: null })
      // A right code gives the guesses back.
      await h.adapter.markSessionConfirmed('s-here', 'u-ama', at)
      expect(await guess()).toEqual({ lockedUntil: null })
      expect(await guess()).toEqual({ lockedUntil: null })
      // The last one allowed is still taken, and locks.
      expect(await guess()).toEqual({ lockedUntil: '2026-10-28T09:01:00.000Z' })
      expect(await guess()).toBeNull()
      expect((await h.adapter.getConfirmState('s-here', 'u-ama'))?.lockedUntil).toBe(
        '2026-10-28T09:01:00.000Z',
      )
      // Once the lock has run out the count starts again.
      expect(await guess(new Date('2026-10-28T09:01:00.000Z'))).toEqual({
        lockedUntil: '2026-10-28T09:01:00.000Z',
      })
      // No authenticator: nothing to guess at.
      expect(await h.adapter.reserveConfirmGuess('u-ben', 3, 60_000, at)).toBeNull()
    })
  })

  it('counts the organizations a person owns, not the ones they are only in', async () => {
    expect(await h.adapter.countOwnedOrganizations('u-ama')).toBe(1)
    expect(await h.adapter.countOwnedOrganizations('u-ben')).toBe(0)
  })

  describe('soleOwnedOrgNames', () => {
    it('names the organizations the person owns alone', async () => {
      expect(await h.adapter.soleOwnedOrgNames('u-ama')).toEqual(['Acme'])
      expect(await h.adapter.soleOwnedOrgNames('u-ben')).toEqual([])
      expect(await h.adapter.soleOwnedOrgNames('u-cleo')).toEqual(['Globex'])
    })
  })

  describe('stepDownAsOwner', () => {
    it('changes nothing for the only owner of an organization, and names it', async () => {
      await h.adapter.setOrgRole('org-globex', 'u-ama', 'owner')
      expect(await h.adapter.stepDownAsOwner('u-ama')).toEqual(['Acme'])
      expect(await h.adapter.getOrgRole('org-acme', 'u-ama')).toBe('owner')
      // Globex has another owner, but it is all or none.
      expect(await h.adapter.getOrgRole('org-globex', 'u-ama')).toBe('owner')
    })

    it('leaves the last of two owners in place when both go', async () => {
      await h.adapter.setOrgRole('org-acme', 'u-ben', 'owner')
      expect(await h.adapter.stepDownAsOwner('u-ama')).toEqual([])
      expect(await h.adapter.getOrgRole('org-acme', 'u-ama')).toBe('admin')
      expect(await h.adapter.stepDownAsOwner('u-ben')).toEqual(['Acme'])
      expect(await h.adapter.getOrgRole('org-acme', 'u-ben')).toBe('owner')
    })
  })

  describe('sessions', () => {
    it('lists only the person’s unexpired sessions, the current one first', async () => {
      const rows = await h.adapter.listAccountSessions('u-ama', 's-here', NOW)
      expect(rows.map((r) => [r.id, r.current])).toEqual([
        ['s-here', true],
        ['s-phone', false],
        ['s-laptop', false],
      ])
      expect(rows[0]).toMatchObject({
        userAgent: 'curl/8.7.1',
        ipAddress: '81.2.69.160',
        createdAt: T0,
        updatedAt: '2026-10-28T09:00:00.000Z',
      })
      expect(rows[0]).not.toHaveProperty('token')
    })

    it('signs out one other session, never the current one or someone else’s', async () => {
      expect(await h.adapter.revokeAccountSession('u-ama', 's-phone', 's-here')).toBe(true)
      expect(await h.adapter.revokeAccountSession('u-ama', 's-phone', 's-here')).toBe(false)
      expect(await h.adapter.revokeAccountSession('u-ama', 's-here', 's-here')).toBe(false)
      expect(await h.adapter.revokeAccountSession('u-ama', 's-ben', 's-here')).toBe(false)
      expect(await h.count('session', "id = 's-ben'")).toBe(1)
      expect(await h.count('session', "id = 's-here'")).toBe(1)
      expect(await h.count('session', "id = 's-phone'")).toBe(0)
    })

    it('signs out every other session of the person and says how many', async () => {
      expect(await h.adapter.revokeOtherAccountSessions('u-ama', 's-here')).toBe(3)
      expect(await h.count('session', "id = 's-here'")).toBe(1)
      expect(await h.count('session', "id = 's-ben'")).toBe(1)
      expect(await h.adapter.revokeOtherAccountSessions('u-ama', 's-here')).toBe(0)
    })
  })

  // Each request for a sign-in link writes a row, and nothing removed one that had run out.
  describe('sign-in links that ran out', () => {
    it('are deleted once they ran out before the time given, and no others', async () => {
      const link = (id: string, expiresAt: string) => ({ id, identifier: `token-${id}`, value: '{}', expiresAt }) // prettier-ignore
      await h.db
        .insert(h.schema.verification)
        .values([
          link('old', '2026-10-01T00:00:00.000Z'),
          link('older', '2026-09-01T00:00:00.000Z'),
          link('live', '2026-10-28T12:10:00.000Z'),
        ])
      expect(await h.adapter.purgeExpiredVerifications('2026-10-27T12:00:00.000Z')).toBe(2)
      const left = (await h.db.select().from(h.schema.verification)) as { id: string }[]
      expect(left.map((row) => row.id)).toEqual(['live'])
    })
  })

  describe('exportAccount', () => {
    it('holds the person’s own rows: profile, providers, memberships with their grants', async () => {
      const s = h.schema
      await h.db.insert(s.projectMembers).values({
        projectId: 'p-g',
        userId: 'u-ama',
        role: 'member',
        createdAt: T0,
      })
      await h.db.insert(s.workspaceMembers).values({
        workspaceId: 'ws-g',
        userId: 'u-ama',
        role: 'editor',
        createdAt: T0,
      })
      await h.db.insert(s.workspaceMembers).values({
        workspaceId: 'ws-sales',
        userId: 'u-ben',
        role: 'viewer',
        createdAt: T0,
      })
      expect(await h.adapter.exportAccount('u-ama', 's-here', NOW)).toEqual({
        name: 'Ama Mensah',
        email: 'ama@acme.test',
        photo: false,
        providers: [{ id: 'a-gh', providerId: 'github', connectedAt: '2026-10-21T00:00:00.000Z' }],
        sessions: [
          expect.objectContaining({ id: 's-here', current: true, ipAddress: '81.2.69.160' }),
          expect.objectContaining({
            id: 's-phone',
            current: false,
            updatedAt: '2026-10-28T11:00:00.000Z',
          }),
          expect.objectContaining({ id: 's-laptop', current: false }),
        ],
        memberships: [
          { organization: 'Acme', role: 'owner', projects: [], workspaces: [] },
          {
            organization: 'Globex',
            role: 'member',
            projects: [{ name: 'Globex app', role: 'member' }],
            workspaces: [{ project: 'Globex app', name: 'Default', role: 'editor' }],
          },
        ],
      })
    })

    it('says whether there is a photo without carrying it', async () => {
      await h.db
        .update(h.schema.user)
        .set({ image: 'data:image/png;base64,AAAA' })
        .where(eq(h.schema.user.id, 'u-ama'))
      const exported = await h.adapter.exportAccount('u-ama', 's-here', NOW)
      expect(exported?.photo).toBe(true)
      expect(JSON.stringify(exported)).not.toContain('base64')
    })
  })
})
