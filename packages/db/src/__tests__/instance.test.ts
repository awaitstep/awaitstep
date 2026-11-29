import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { eq } from 'drizzle-orm'
import {
  type Harness,
  NOW,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// Instance settings on every driver, over the shared seed: Ama, Ben and Cleo
// were created at the same moment, so Ama (first by id) is the oldest account.

const LATER = new Date('2026-11-29T10:00:00.000Z')
const TTL = 60 * 60 * 1000
const IN_AN_HOUR = new Date(NOW.getTime() + TTL).toISOString()

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('instance settings on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const owners = async () =>
    (
      await h.db
        .select({ id: h.schema.user.id })
        .from(h.schema.user)
        .where(eq(h.schema.user.instanceOwner, true))
    )
      .map((r: { id: string }) => r.id)
      .sort()

  const invite = (id: string, email: string, status: string, expiresAt: string) =>
    h.db.insert(h.schema.invitation).values({
      id,
      email,
      inviterId: 'u-ama',
      organizationId: 'org-acme',
      role: 'member',
      status,
      expiresAt,
      createdAt: T0,
    })

  it('starts with every rule open, no setup stamp and no owner', async () => {
    expect(await h.adapter.getInstanceRules()).toEqual({
      signups: 'open',
      allowedDomains: [],
      orgCreation: 'anyone',
      requireSecondStep: false,
      disabledFeatures: [],
      setupAt: null,
      hasOwner: false,
    })
  })

  describe('claimInstanceOwner', () => {
    it('gives the install to the oldest account, once', async () => {
      expect(await h.adapter.claimInstanceOwner()).toBe('u-ama')
      expect(await h.adapter.claimInstanceOwner()).toBeNull()
      expect(await owners()).toEqual(['u-ama'])
      expect((await h.adapter.getInstanceRules())?.hasOwner).toBe(true)
    })

    it('hands nothing over once the install was set up, even with no owner left', async () => {
      // Its owners are gone (two deleted their accounts at once): the oldest
      // account left must not inherit the install.
      await h.adapter.claimInstanceOwner()
      await h.adapter.updateInstanceSettings('u-ama', { setupDone: true }, LATER)
      await h.db.update(h.schema.user).set({ instanceOwner: false })
      expect(await h.adapter.claimInstanceOwner()).toBeNull()
      expect(await owners()).toEqual([])
    })

    it('leaves an install that has an owner alone, even when the owner is not the oldest', async () => {
      await h.adapter.grantInstanceOwnerByEmail('u-cleo', ['cleo@globex.test'])
      expect(await h.adapter.claimInstanceOwner()).toBeNull()
      expect(await owners()).toEqual(['u-cleo'])
    })
  })

  describe('grantInstanceOwnerByEmail', () => {
    it('makes the account an owner only when its own address is listed', async () => {
      expect(await h.adapter.grantInstanceOwnerByEmail('u-ben', ['ama@acme.test'])).toBe(false)
      expect(await h.adapter.grantInstanceOwnerByEmail('u-ben', [])).toBe(false)
      expect(await h.adapter.grantInstanceOwnerByEmail('u-ben', ['ben@acme.test'])).toBe(true)
      expect(await owners()).toEqual(['u-ben'])
      // Already an owner: nothing new to grant.
      expect(await h.adapter.grantInstanceOwnerByEmail('u-ben', ['ben@acme.test'])).toBe(false)
      expect(await owners()).toEqual(['u-ben'])
    })

    it('never goes by an address the account has not proven its own', async () => {
      await h.db
        .update(h.schema.user)
        .set({ emailVerified: false })
        .where(eq(h.schema.user.id, 'u-ben'))
      expect(await h.adapter.grantInstanceOwnerByEmail('u-ben', ['ben@acme.test'])).toBe(false)
      await h.adapter.claimInstanceOwner()
      // Unproven, Ben's address is invited instead: proving it makes him an owner.
      expect(await h.adapter.addInstanceOwner('u-ama', 'ben@acme.test', TTL, NOW)).toEqual({
        invite: { email: 'ben@acme.test', createdAt: NOW.toISOString(), expiresAt: IN_AN_HOUR },
      })
      expect(await owners()).toEqual(['u-ama'])
      expect(await h.adapter.acceptInstanceOwnerInvite('u-ben', NOW)).toBe(false)
    })
  })

  describe('owner-only reads and writes', () => {
    beforeEach(async () => {
      await h.adapter.claimInstanceOwner()
    })

    it('answers nothing to an account that is not an owner', async () => {
      expect(await h.adapter.getInstanceSettings('u-ben')).toBeNull()
      expect(await h.adapter.listInstanceOwners('u-ben')).toBeNull()
      expect(await h.adapter.updateInstanceSettings('u-ben', { signups: 'invited' })).toBeNull()
      expect(await h.adapter.addInstanceOwner('u-ben', 'ben@acme.test', TTL)).toBeNull()
      expect(await h.adapter.addInstanceOwner('u-ben', 'new@else.test', TTL)).toBeNull()
      expect(await h.adapter.removeInstanceOwnerInvite('u-ben', 'new@else.test')).toBe(false)
      expect(await h.adapter.removeInstanceOwner('u-ben', 'u-ama')).toBeNull()
      expect((await h.adapter.getInstanceRules())?.signups).toBe('open')
      expect(await owners()).toEqual(['u-ama'])
    })

    it('saves only the fields named and keeps the rest', async () => {
      await h.adapter.updateInstanceSettings(
        'u-ama',
        { signups: 'invited', allowedDomains: ['acme.test'], disabledFeatures: ['playground'] },
        NOW,
      )
      const saved = await h.adapter.updateInstanceSettings('u-ama', { orgCreation: 'owners' }, NOW)
      expect(saved).toEqual({
        signups: 'invited',
        allowedDomains: ['acme.test'],
        orgCreation: 'owners',
        requireSecondStep: false,
        disabledFeatures: ['playground'],
        setupAt: null,
      })
      expect(await h.adapter.getInstanceSettings('u-ama')).toEqual({ ...saved, owners: 1 })
    })

    it('lets an owner require a second step only once they have one themselves', async () => {
      // Without one they could not turn it off again: every call would be refused.
      expect(
        await h.adapter.updateInstanceSettings('u-ama', { requireSecondStep: true }, LATER),
      ).toBeNull()
      expect((await h.adapter.getInstanceRules())?.requireSecondStep).toBe(false)
      await h.db
        .update(h.schema.user)
        .set({ twoFactorEnabled: true })
        .where(eq(h.schema.user.id, 'u-ama'))
      expect(
        (await h.adapter.updateInstanceSettings('u-ama', { requireSecondStep: true }, LATER))
          ?.requireSecondStep,
      ).toBe(true)
      // Turning it off never needs one.
      expect(
        (await h.adapter.updateInstanceSettings('u-ama', { requireSecondStep: false }, LATER))
          ?.requireSecondStep,
      ).toBe(false)
    })

    it('stamps the first-run setup once', async () => {
      const first = await h.adapter.updateInstanceSettings('u-ama', { setupDone: true }, NOW)
      const again = await h.adapter.updateInstanceSettings('u-ama', { setupDone: true }, LATER)
      expect(first?.setupAt).toBe(NOW.toISOString())
      expect(again?.setupAt).toBe(NOW.toISOString())
    })

    it('adds an owner by the address of an existing account, in any letter case', async () => {
      expect(await h.adapter.addInstanceOwner('u-ama', 'Ben@Acme.test', TTL)).toEqual({
        owner: { id: 'u-ben', name: 'Ben Okoro', email: 'ben@acme.test', image: null },
      })
      expect((await h.adapter.listInstanceOwners('u-ben'))?.owners.map((o) => o.id)).toEqual([
        'u-ama',
        'u-ben',
      ])
    })

    it('removes an owner but never the last one', async () => {
      expect(await h.adapter.removeInstanceOwner('u-ama', 'u-ama')).toBeNull()
      expect(await h.adapter.isOnlyInstanceOwner('u-ama')).toBe(true)

      await h.adapter.addInstanceOwner('u-ama', 'ben@acme.test', TTL)
      expect(await h.adapter.isOnlyInstanceOwner('u-ama')).toBe(false)
      expect(await h.adapter.isInstanceOwnerEmail('BEN@acme.test')).toBe(true)
      expect(await h.adapter.isInstanceOwnerEmail('cleo@globex.test')).toBe(false)
      expect(await h.adapter.removeInstanceOwner('u-ben', 'u-ama')).toEqual({
        name: expect.any(String),
      })
      expect(await owners()).toEqual(['u-ben'])
      expect(await h.adapter.removeInstanceOwner('u-ben', 'u-cleo')).toBeNull()
    })
  })

  describe('owner invites', () => {
    beforeEach(async () => {
      await h.adapter.claimInstanceOwner()
    })

    it('invites an address with no account, renews it, lists it and withdraws it', async () => {
      expect(await h.adapter.addInstanceOwner('u-ama', 'New@Else.test', TTL, NOW)).toEqual({
        invite: { email: 'new@else.test', createdAt: NOW.toISOString(), expiresAt: IN_AN_HOUR },
      })
      expect(await h.adapter.addInstanceOwner('u-ama', 'new@else.test', TTL, LATER)).toEqual({
        invite: {
          email: 'new@else.test',
          createdAt: LATER.toISOString(),
          expiresAt: new Date(LATER.getTime() + TTL).toISOString(),
        },
      })
      expect(await h.adapter.listInstanceOwners('u-ama', LATER)).toEqual({
        owners: [{ id: 'u-ama', name: 'Ama Mensah', email: 'ama@acme.test', image: null }],
        invites: [
          {
            email: 'new@else.test',
            createdAt: LATER.toISOString(),
            expiresAt: new Date(LATER.getTime() + TTL).toISOString(),
          },
        ],
      })
      expect(await h.adapter.isInstanceOwnerEmail('NEW@else.test', LATER)).toBe(true)
      expect((await h.adapter.getSignUpFacts('new@else.test', LATER))?.ownerInvited).toBe(true)
      expect(await h.adapter.removeInstanceOwnerInvite('u-ama', 'NEW@else.test')).toBe(true)
      expect((await h.adapter.listInstanceOwners('u-ama', LATER))?.invites).toEqual([])
    })

    it('stops counting an invite once it expires', async () => {
      await h.adapter.addInstanceOwner('u-ama', 'new@else.test', TTL, NOW)
      const after = new Date(NOW.getTime() + TTL + 1)
      expect((await h.adapter.listInstanceOwners('u-ama', after))?.invites).toEqual([])
      expect(await h.adapter.isInstanceOwnerEmail('new@else.test', after)).toBe(false)
      expect((await h.adapter.getSignUpFacts('new@else.test', after))?.invited).toBe(false)
    })

    it('makes the account an owner once it proves the address, and is used up', async () => {
      await h.db
        .update(h.schema.user)
        .set({ emailVerified: false })
        .where(eq(h.schema.user.id, 'u-ben'))
      await h.adapter.addInstanceOwner('u-ama', 'ben@acme.test', TTL, NOW)
      expect(await h.adapter.acceptInstanceOwnerInvite('u-ben', NOW)).toBe(false)
      await h.db
        .update(h.schema.user)
        .set({ emailVerified: true })
        .where(eq(h.schema.user.id, 'u-ben'))
      expect(await h.adapter.acceptInstanceOwnerInvite('u-ben', NOW)).toBe(true)
      expect(await owners()).toEqual(['u-ama', 'u-ben'])
      expect((await h.adapter.listInstanceOwners('u-ama', NOW))?.invites).toEqual([])
      expect(await h.adapter.acceptInstanceOwnerInvite('u-ben', NOW)).toBe(false)
    })
  })

  describe('getSignUpFacts', () => {
    it.each([
      ['an open invitation', 'pending', '2026-11-30T00:00:00.000Z', true],
      ['an expired invitation', 'pending', '2026-10-01T00:00:00.000Z', false],
      ['an accepted invitation', 'accepted', '2026-11-30T00:00:00.000Z', false],
    ])('counts %s as invited: %s', async (_label, status, expiresAt, invited) => {
      await invite('inv-1', 'New@Person.test', status, expiresAt)
      expect(await h.adapter.getSignUpFacts('new@person.test', NOW)).toEqual({
        signups: 'open',
        allowedDomains: [],
        invited,
        ownerInvited: false,
        hasAccount: false,
        isOwner: false,
      })
      expect((await h.adapter.getSignUpFacts('other@person.test', NOW))?.invited).toBe(false)
    })

    it('says whether an account has the address, in any case', async () => {
      const [ama] = await h.db.select({ email: h.schema.user.email }).from(h.schema.user)
      const facts = await h.adapter.getSignUpFacts(ama!.email.toUpperCase(), NOW)
      expect(facts?.hasAccount).toBe(true)
      expect((await h.adapter.getSignUpFacts('nobody@person.test', NOW))?.hasAccount).toBe(false)
    })

    it('says whether that account is an instance owner', async () => {
      expect((await h.adapter.getSignUpFacts('AMA@acme.test', NOW))?.isOwner).toBe(false)
      await h.adapter.claimInstanceOwner()
      expect((await h.adapter.getSignUpFacts('AMA@acme.test', NOW))?.isOwner).toBe(true)
      expect((await h.adapter.getSignUpFacts('ben@acme.test', NOW))?.isOwner).toBe(false)
    })
  })

  describe('hasSecondStep', () => {
    it('is true with an authenticator app or a passkey, false with neither', async () => {
      const s = h.schema
      await h.db.update(s.user).set({ twoFactorEnabled: true }).where(eq(s.user.id, 'u-ama'))
      await h.db.insert(s.passkey).values({
        id: 'pk-1',
        publicKey: 'key',
        userId: 'u-ben',
        credentialID: 'cred-1',
        counter: 0,
        deviceType: 'singleDevice',
        backedUp: false,
      })
      expect(await h.adapter.hasSecondStep('u-ama')).toBe(true)
      expect(await h.adapter.hasSecondStep('u-ben')).toBe(true)
      expect(await h.adapter.hasSecondStep('u-cleo')).toBe(false)
    })
  })
})
