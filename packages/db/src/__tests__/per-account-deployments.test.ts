import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every test opens its own Postgres; under a parallel `pnpm test` that can run
// past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { eq } from 'drizzle-orm'
import {
  type Harness,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// Where each version went is a record per account: what is live on each one,
// and a takedown that marks the account's rows instead of deleting them.

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('per-account deployments on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  async function account(id: string, name: string) {
    await h.adapter.createConnection({
      id,
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name,
      credentials: '{}',
    })
  }

  async function deploy(
    id: string,
    versionId: string,
    connectionId: string,
    createdAt: string,
    status = 'success',
  ) {
    await h.db.insert(h.schema.deployments).values({
      id,
      workflowId: 'wf-enrich',
      versionId,
      versionNumber: Number(versionId.split('-').pop()),
      connectionId,
      serviceName: id,
      status,
      createdBy: 'u-ben',
      createdAt,
    })
  }

  /** The lock a deploy to that account reads, beside the account itself. */
  async function liveLocked(workflowId: string, connectionId: string, organizationId = 'org-acme') {
    const found = await h.adapter.getConnectionForDeploy(
      connectionId,
      organizationId,
      'p-101',
      workflowId,
    )
    return found?.liveLocked
  }

  async function versions(...numbers: number[]) {
    await h.db.insert(h.schema.workflowVersions).values(
      numbers.map((n) => ({
        id: `v-enrich-${n}`,
        workflowId: 'wf-enrich',
        version: n,
        ir: '{}',
        createdAt: T0,
      })),
    )
  }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    // The seed's own deploys have no account; these tests deploy on two.
    await h.db.delete(h.schema.deployments).where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
    await account('c-a', 'Account A')
    await account('c-b', 'Account B')
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  describe('what is live on each account', () => {
    it('names each account’s newest successful deploy, with its version and who sent it', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-b2', 'v-enrich-2', 'c-b', '2026-10-22T00:00:00.000Z')
      await deploy('d-b1', 'v-enrich-1', 'c-b', '2026-10-23T00:00:00.000Z')
      // A failed deploy on A changes nothing there.
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-24T00:00:00.000Z', 'failed')

      expect(await h.adapter.listLiveDeployments('wf-enrich')).toEqual([
        {
          id: 'c-b',
          name: 'Account B',
          deploymentId: 'd-b1',
          serviceUrl: null,
          provider: 'cloudflare',
          versionId: 'v-enrich-1',
          version: 1,
          versionLocked: false,
          deployedAt: '2026-10-23T00:00:00.000Z',
          deployedByName: 'Ben Okoro',
        },
        {
          id: 'c-a',
          name: 'Account A',
          deploymentId: 'd-a1',
          serviceUrl: null,
          provider: 'cloudflare',
          versionId: 'v-enrich-1',
          version: 1,
          versionLocked: false,
          deployedAt: '2026-10-21T00:00:00.000Z',
          deployedByName: 'Ben Okoro',
        },
      ])
    })

    it('keeps the version number once the version is deleted', async () => {
      await versions(3)
      await deploy('d-a3', 'v-enrich-3', 'c-a', '2026-10-21T00:00:00.000Z')
      await h.db
        .delete(h.schema.workflowVersions)
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-3'))
      expect(await h.adapter.listLiveDeployments('wf-enrich')).toMatchObject([
        { id: 'c-a', versionId: null, version: 3 },
      ])
    })

    it('knows whether the version live on one account is locked', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-b2', 'v-enrich-2', 'c-b', '2026-10-22T00:00:00.000Z')
      await h.db
        .update(h.schema.workflowVersions)
        .set({ locked: 1 })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      expect(await liveLocked('wf-enrich', 'c-a')).toBe(true)
      expect(await liveLocked('wf-enrich', 'c-b')).toBe(false)
    })

    it('reads a deploy’s account with its lock and the settings saved for it, in one statement', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await h.adapter.upsertDeploymentConfig({
        id: 'dc-a',
        workflowId: 'wf-enrich',
        connectionId: 'c-a',
        provider: 'cloudflare',
        config: '{"workersDev":true}',
      })
      const read = (workflowId: string, connectionId: string) =>
        h.adapter.getConnectionForDeploy(connectionId, 'org-acme', 'p-101', workflowId)
      expect(await read('wf-enrich', 'c-a')).toMatchObject({
        connection: { id: 'c-a', credentials: '{}' },
        liveLocked: false,
        storedConfig: '{"workersDev":true}',
      })
      // Settings are one workflow's on one account: neither another account nor another workflow reads them.
      expect((await read('wf-enrich', 'c-b'))?.storedConfig).toBeNull()
      expect((await read('wf-sync', 'c-a'))?.storedConfig).toBeNull()
      // Another organization's account is not found, whatever is deployed on it.
      expect(
        await h.adapter.getConnectionForDeploy('c-a', 'org-globex', 'p-g', 'wf-enrich'),
      ).toBeNull()
    })
  })

  describe('settings saved over what was read', () => {
    it('are stored only while what was read is still what is stored', async () => {
      const save = (config: string, replaces?: string | null) =>
        h.adapter.upsertDeploymentConfig({
          id: `dc-${config}`,
          workflowId: 'wf-enrich',
          connectionId: 'c-a',
          provider: 'cloudflare',
          config,
          replaces,
        })
      const stored = async () =>
        (await h.adapter.getDeploymentConfig('wf-enrich', 'c-a'))?.config ?? null
      // Nothing was read and nothing is there: written.
      expect(await save('{"a":1}', null)).toBe(true)
      // Nothing was read, but another save got there first.
      expect(await save('{"b":2}', null)).toBe(false)
      expect(await stored()).toBe('{"a":1}')
      // Merged over settings that are no longer the stored ones.
      expect(await save('{"c":3}', '{"old":0}')).toBe(false)
      expect(await stored()).toBe('{"a":1}')
      // Merged over the stored ones.
      expect(await save('{"a":1,"c":3}', '{"a":1}')).toBe(true)
      expect(await stored()).toBe('{"a":1,"c":3}')
      // A write that read nothing to hold to stores whatever is there.
      expect(await save('{"d":4}')).toBe(true)
      expect(await stored()).toBe('{"d":4}')
      expect(await h.count('deployment_configs')).toBe(1)
    })
  })

  describe('one rule for live, everywhere', () => {
    it('counts a deploy on a deleted account as live nowhere, in the lists as on the page', async () => {
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-21T00:00:00.000Z')
      // Deleted under a live deploy, as a delete allowed before it refused that.
      await h.db.delete(h.schema.connections).where(eq(h.schema.connections.id, 'c-a'))
      expect(await h.adapter.listLiveDeployments('wf-enrich')).toEqual([])
      const { data } = await h.adapter.listWorkflowsWithStatus('p-101')
      expect(data.find((w) => w.id === 'wf-enrich')).toMatchObject({
        deployStatus: null,
        deployVersionId: null,
        deployedVersion: null,
      })
    })

    it('reads the lock of the version the account runs, unlocked once that version is gone', async () => {
      await versions(3)
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-a3', 'v-enrich-3', 'c-a', '2026-10-22T00:00:00.000Z')
      await h.db
        .update(h.schema.workflowVersions)
        .set({ locked: 1 })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      // Deleted before the delete rule looked at every account: A still runs it.
      await h.db
        .delete(h.schema.workflowVersions)
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-3'))
      expect(await liveLocked('wf-enrich', 'c-a')).toBe(false)
    })

    it('names each deployment’s account in the list', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      const { data } = await h.adapter.listDeploymentsByWorkflow('wf-enrich')
      expect(data.map((d) => d.connectionName)).toEqual(['Account A'])
    })

    it('never names another organization’s account', async () => {
      await h.adapter.createConnection({
        id: 'c-globex',
        organizationId: 'org-globex',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name: 'Globex prod',
        credentials: '{}',
      })
      await deploy('d-g', 'v-enrich-1', 'c-globex', '2026-10-21T00:00:00.000Z')
      const { data } = await h.adapter.listDeploymentsByWorkflow('wf-enrich')
      expect(data.map((d) => [d.id, d.connectionName])).toEqual([['d-g', null]])
    })
  })

  describe('a takedown on one account', () => {
    beforeEach(async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-22T00:00:00.000Z')
      await deploy('d-b2', 'v-enrich-2', 'c-b', '2026-10-23T00:00:00.000Z')
    })

    it('marks that account’s rows taken down, by whom and when, and keeps them listed', async () => {
      await h.adapter.takeDownDeploymentsOnConnection(
        'wf-enrich',
        'c-a',
        '2026-11-01T00:00:00.000Z',
        'u-ama',
      )
      const { data } = await h.adapter.listDeploymentsByWorkflow('wf-enrich')
      expect(data.map((d) => [d.id, d.status, d.version, d.connectionId])).toEqual([
        ['d-b2', 'success', 2, 'c-b'],
        ['d-a2', 'taken_down', 2, 'c-a'],
        ['d-a1', 'taken_down', 1, 'c-a'],
      ])
      // Who took them down stays on the rows; the list does not carry people's ids.
      const stored = await h.db
        .select({ id: h.schema.deployments.id, takenDownBy: h.schema.deployments.takenDownBy })
        .from(h.schema.deployments)
        .where(eq(h.schema.deployments.workflowId, 'wf-enrich'))
      expect(
        Object.fromEntries(
          stored.map((d: { id: string; takenDownBy: string | null }) => [d.id, d.takenDownBy]),
        ),
      ).toEqual({
        'd-b2': null,
        'd-a2': 'u-ama',
        'd-a1': 'u-ama',
      })
      expect(data.find((d) => d.id === 'd-a2')?.takenDownAt).toEqual(expect.any(String))
      expect((await h.adapter.listLiveDeployments('wf-enrich')).map((l) => l.id)).toEqual(['c-b'])
      // A trigger can no longer name A.
      expect(await h.adapter.getConnectionDeployedWith('c-a', 'org-acme', 'wf-enrich')).toBeNull()
    })

    it('leaves a deploy that finished after it started live, and a failed one failed', async () => {
      await deploy('d-a0', 'v-enrich-1', 'c-a', '2026-10-20T12:00:00.000Z', 'failed')
      await h.adapter.takeDownDeploymentsOnConnection(
        'wf-enrich',
        'c-a',
        '2026-10-21T12:00:00.000Z',
        'u-ama',
      )
      const status = async (id: string) =>
        (
          await h.db
            .select({ status: h.schema.deployments.status })
            .from(h.schema.deployments)
            .where(eq(h.schema.deployments.id, id))
        )[0]?.status
      expect(await status('d-a1')).toBe('taken_down')
      expect(await status('d-a2')).toBe('success')
      expect(await status('d-a0')).toBe('failed')
    })

    it('keeps the workflow deployed in the lists while another account still runs it', async () => {
      await h.adapter.takeDownDeploymentsOnConnection(
        'wf-enrich',
        'c-b',
        '2026-11-01T00:00:00.000Z',
        'u-ama',
      )
      let { data } = await h.adapter.listWorkflowsWithStatus('p-101')
      expect(data.find((w) => w.id === 'wf-enrich')).toMatchObject({
        deployStatus: 'success',
        deployVersionId: 'v-enrich-2',
        deployedVersion: 2,
      })
      await h.adapter.takeDownDeploymentsOnConnection(
        'wf-enrich',
        'c-a',
        '2026-11-01T00:00:00.000Z',
        'u-ama',
      )
      ;({ data } = await h.adapter.listWorkflowsWithStatus('p-101'))
      expect(data.find((w) => w.id === 'wf-enrich')).toMatchObject({
        deployStatus: 'taken_down',
        deployVersionId: null,
        deployedVersion: null,
      })
    })
  })

  describe('one account connected twice', () => {
    beforeEach(async () => {
      for (const [id, accountId] of [
        ['c-a', 'acct-one'],
        ['c-again', 'acct-one'],
        ['c-b', 'acct-two'],
      ] as const) {
        if (id === 'c-again') await account(id, 'Acme again')
        await h.db
          .update(h.schema.connections)
          .set({ accountId })
          .where(eq(h.schema.connections.id, id))
      }
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-again2', 'v-enrich-2', 'c-again', '2026-10-22T00:00:00.000Z')
      await deploy('d-b1', 'v-enrich-1', 'c-b', '2026-10-23T00:00:00.000Z')
    })

    const live = async () =>
      Object.fromEntries(
        (await h.adapter.listItemLiveAccounts('wf-enrich')).map((l) => [l.accountId, l.version]),
      )
    const takeDown = (connectionId: string, options?: { left?: boolean }) =>
      h.adapter.takeDownDeploymentsOnConnection(
        'wf-enrich',
        connectionId,
        '2026-11-01T00:00:00.000Z',
        'u-ama',
        options,
      )

    it('shows the newest deploy there on both connections, and marks only that one live', async () => {
      expect(await live()).toEqual({ 'c-a': 2, 'c-again': 2, 'c-b': 1 })
      const { data } = await h.adapter.listItemDeployments('wf-enrich')
      expect(data.filter((d) => d.live).map((d) => d.id)).toEqual(['d-b1', 'd-again2'])
    })

    it('offers a run once, on the connection the live deploy went out through while the project uses it', async () => {
      const offered = async (options?: { dropped?: boolean }) =>
        (await h.adapter.listItemRunTargets('wf-enrich', options)).map((l) => l.accountId)
      await h.db.insert(h.schema.projectConnections).values(
        ['c-a', 'c-again', 'c-b'].map((connectionId) => ({
          projectId: 'p-101',
          connectionId,
          createdAt: T0,
        })),
      )
      expect((await h.adapter.listItemLiveAccounts('wf-enrich')).map((l) => l.accountId)).toEqual([
        'c-b',
        'c-again',
        'c-a',
      ])
      expect(await offered()).toEqual(['c-b', 'c-again'])
      // Asked for every connection, as for settings kept for each: none is left out.
      expect(await offered({ dropped: true })).toEqual(['c-b', 'c-again', 'c-a'])
      await h.db
        .delete(h.schema.projectConnections)
        .where(eq(h.schema.projectConnections.connectionId, 'c-again'))
      expect(await offered()).toEqual(['c-b', 'c-a'])
    })

    it('starts what runs there through either connection, and compares its settings', async () => {
      await h.db
        .update(h.schema.deployments)
        .set({ serviceUrl: 'https://two.example.com', configSnapshot: '{"two":2}' })
        .where(eq(h.schema.deployments.id, 'd-again2'))
      await h.db
        .insert(h.schema.projectConnections)
        .values({ projectId: 'p-101', connectionId: 'c-a', createdAt: T0 })
      for (const id of ['c-a', 'c-again']) {
        expect(
          await h.adapter.getConnectionDeployedWith(id, 'org-acme', 'wf-enrich'),
        ).toMatchObject({ id, deployedVersionNumber: 2, deploySettings: '{"two":2}' })
        expect(await h.adapter.getLiveService(id, 'org-acme', 'wf-enrich')).toMatchObject({
          connectionId: id,
          versionNumber: 2,
        })
      }
      expect(await h.adapter.getItemDeployAccount('wf-enrich', { asked: 'c-a' })).toMatchObject({
        accountId: 'c-a',
        liveConfig: '{"two":2}',
      })
    })

    it('takes it down on both, leaving another account and nothing that holds a delete', async () => {
      expect(await takeDown('c-again')).toBe(true)
      expect(await live()).toEqual({ 'c-b': 1 })
      expect((await h.adapter.getItemRemoval('wf-enrich', { userId: 'u-ama' }))?.deployed).toBe(
        true,
      )
      await takeDown('c-b')
      expect((await h.adapter.getItemRemoval('wf-enrich', { userId: 'u-ama' }))?.deployed).toBe(
        false,
      )
    })

    it('leaves the other connection able to take down a worker that was left running', async () => {
      await takeDown('c-again', { left: true })
      expect(await live()).toEqual({ 'c-a': 1, 'c-b': 1 })
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).not.toBeNull()
    })
  })

  describe('a locked live version', () => {
    async function lock(versionId: string, locked = 1) {
      await h.db
        .update(h.schema.workflowVersions)
        .set({ locked })
        .where(eq(h.schema.workflowVersions.id, versionId))
    }

    it('reads the version live on an account and its lock, newest only', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-22T00:00:00.000Z')
      await lock('v-enrich-1')
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).toMatchObject({
        id: 'c-a',
        name: 'Account A',
        liveVersion: 2,
        liveLocked: false,
      })
      await lock('v-enrich-2')
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).toMatchObject({
        liveVersion: 2,
        liveLocked: true,
      })
    })

    it('breaks a created_at tie by id, as the live rule does', async () => {
      const at = '2026-10-21T00:00:00.000Z'
      await deploy('d-a1', 'v-enrich-1', 'c-a', at)
      await deploy('d-a2', 'v-enrich-2', 'c-a', at)
      // d-a2 is the higher id, so it is the live row even on the same timestamp.
      await lock('v-enrich-1')
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).toMatchObject({
        liveVersion: 2,
        liveLocked: false,
      })
      await lock('v-enrich-2')
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).toMatchObject({
        liveLocked: true,
      })
    })

    // sc-641: the Worker goes by the workflow's id on whichever account, so the lock holds the account.
    it('holds every connection to the account it runs on, and no other', async () => {
      async function onAccount(id: string, accountId: string | null, provider = 'cloudflare') {
        await h.adapter.createConnection({
          id,
          organizationId: 'org-acme',
          createdBy: 'u-ama',
          provider,
          name: id,
          credentials: '{}',
          facts: {
            accountSuffix: accountId?.slice(-4) ?? null,
            accountId,
            authKind: 'api-token',
            canDeploy: true,
          },
        })
      }
      await h.db
        .update(h.schema.connections)
        .set({ accountId: 'acct-one' })
        .where(eq(h.schema.connections.id, 'c-a'))
      await onAccount('c-a-again', 'acct-one')
      await onAccount('c-two', 'acct-two')
      await onAccount('c-unknown', null)
      await onAccount('c-other-provider', 'acct-one', 'other')
      // c-a-again went out once before, so it is a take-down target too.
      await deploy('d-again1', 'v-enrich-1', 'c-a-again', '2026-10-20T00:00:00.000Z')
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-21T00:00:00.000Z')
      await lock('v-enrich-2')

      expect(await liveLocked('wf-enrich', 'c-a')).toBe(true)
      expect(await liveLocked('wf-enrich', 'c-a-again')).toBe(true)
      // The refusal names the locked version, not the one this connection last sent.
      expect(await h.adapter.getTakedownTarget('c-a-again', 'org-acme', 'wf-enrich')).toMatchObject(
        { liveLocked: true, liveVersion: 1, lockedVersion: 2 },
      )
      // The dashboard draws the same rule: Deploy and Take down refused on both connections, and the
      // locked version to unlock listed once, on the connection it went out through.
      const deployPage = await h.adapter.getItemDeploy('wf-enrich', null)
      expect(
        Object.fromEntries((deployPage?.live ?? []).map((l) => [l.accountId, l.locked])),
      ).toEqual({ 'c-a': true, 'c-a-again': true })
      expect(
        (await h.adapter.listItemLiveAccounts('wf-enrich')).map((l) => [l.accountId, l.locked]),
      ).toEqual([
        ['c-a', true],
        ['c-a-again', true],
      ])
      expect(
        (await h.adapter.getItemRemoval('wf-enrich', { userId: 'u-ama' }))?.lockedLive.map((l) => [
          l.accountId,
          l.version,
        ]),
      ).toEqual([['c-a', 2]])
      expect(await liveLocked('wf-enrich', 'c-two')).toBe(false)
      expect(await liveLocked('wf-enrich', 'c-unknown')).toBe(false)
      expect(await liveLocked('wf-enrich', 'c-other-provider')).toBe(false)
      // c-b has no account id stored: it matches only itself.
      expect(await liveLocked('wf-enrich', 'c-b')).toBe(false)
    })

    // A newer deploy through another connection to the account replaced the locked one there: the lock
    // no longer holds what runs, on either connection.
    it('lets a newer deploy through another connection to the account replace the locked one', async () => {
      for (const id of ['c-a', 'c-a-again']) {
        if (id === 'c-a-again') {
          await h.adapter.createConnection({
            id,
            organizationId: 'org-acme',
            createdBy: 'u-ama',
            provider: 'cloudflare',
            name: id,
            credentials: '{}',
          })
        }
        await h.db
          .update(h.schema.connections)
          .set({ accountId: 'acct-one' })
          .where(eq(h.schema.connections.id, id))
      }
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-21T00:00:00.000Z')
      await lock('v-enrich-2')
      await deploy('d-again1', 'v-enrich-1', 'c-a-again', '2026-10-22T00:00:00.000Z')
      expect(await liveLocked('wf-enrich', 'c-a')).toBe(false)
      expect(await liveLocked('wf-enrich', 'c-a-again')).toBe(false)
    })

    // Rows from before the account id was kept, until the maintenance pass reads them (or for good, when
    // their credentials can't be read): matched by the account's last characters, in any case.
    it('holds by the last characters while a connection’s whole account id is not known yet', async () => {
      await h.db
        .update(h.schema.connections)
        .set({ accountId: 'acct-one', accountSuffix: '-one' })
        .where(eq(h.schema.connections.id, 'c-a'))
      await h.db
        .update(h.schema.connections)
        .set({ accountId: null, accountSuffix: '-ONE' })
        .where(eq(h.schema.connections.id, 'c-b'))
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-21T00:00:00.000Z')
      await lock('v-enrich-2')
      expect(await liveLocked('wf-enrich', 'c-b')).toBe(true)
      await h.db
        .update(h.schema.connections)
        .set({ accountSuffix: '-two' })
        .where(eq(h.schema.connections.id, 'c-b'))
      expect(await liveLocked('wf-enrich', 'c-b')).toBe(false)
    })

    // '' is a provider that names no account: never one account shared by every such connection.
    it('never treats connections that name no account as one', async () => {
      for (const id of ['c-a', 'c-b']) {
        await h.db
          .update(h.schema.connections)
          .set({ accountId: '' })
          .where(eq(h.schema.connections.id, id))
      }
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-21T00:00:00.000Z')
      await lock('v-enrich-2')
      expect(await liveLocked('wf-enrich', 'c-a')).toBe(true)
      expect(await liveLocked('wf-enrich', 'c-b')).toBe(false)
    })

    it('is no take-down target without a live deploy, or for another organization', async () => {
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).toBeNull()
      await h.adapter.createConnection({
        id: 'c-globex',
        organizationId: 'org-globex',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name: 'Globex prod',
        credentials: '{}',
      })
      await deploy('d-g', 'v-enrich-1', 'c-globex', '2026-10-21T00:00:00.000Z')
      expect(await h.adapter.getTakedownTarget('c-globex', 'org-acme', 'wf-enrich')).toBeNull()
    })

    it('records a take down whatever the lock: the worker is already gone when it is written', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-22T00:00:00.000Z')
      await lock('v-enrich-2')
      expect(
        await h.adapter.takeDownDeploymentsOnConnection(
          'wf-enrich',
          'c-a',
          '2026-11-01T00:00:00.000Z',
          'u-ama',
        ),
      ).toBe(true)
      expect(await h.adapter.listLiveDeployments('wf-enrich')).toEqual([])
      // Nothing left to take down there: a second write changes nothing.
      expect(
        await h.adapter.takeDownDeploymentsOnConnection(
          'wf-enrich',
          'c-a',
          '2026-11-01T00:00:00.000Z',
          'u-ama',
        ),
      ).toBe(false)
    })

    it('reads a deleted live version as unlocked for a take down', async () => {
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-22T00:00:00.000Z')
      await lock('v-enrich-2')
      expect(await liveLocked('wf-enrich', 'c-a')).toBe(true)
      await h.db
        .delete(h.schema.workflowVersions)
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-2'))
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).toMatchObject({
        liveVersion: 2,
        liveLocked: false,
      })
      expect(await liveLocked('wf-enrich', 'c-a')).toBe(false)
    })

    it('refuses a delete while a locked version is live on any account, and deletes after unlocking', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-b1', 'v-enrich-1', 'c-b', '2026-10-22T00:00:00.000Z')
      await lock('v-enrich-1')
      expect(await h.adapter.hasLockedLiveVersion('wf-enrich')).toBe(true)
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('locked')
      expect(await h.adapter.getWorkflowById('wf-enrich')).not.toBeNull()
      await lock('v-enrich-1', 0)
      expect(await h.adapter.hasLockedLiveVersion('wf-enrich')).toBe(false)
      // Unlocked, it is still deployed: that holds it until it is taken down (still-deployed.test.ts).
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('deployed')
      for (const account of ['c-a', 'c-b']) {
        await h.adapter.takeDownDeploymentsOnConnection('wf-enrich', account, '2026-11-01T00:00:00.000Z', 'u-ama') // prettier-ignore
      }
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('deleted')
      expect(await h.adapter.getWorkflowById('wf-enrich')).toBeNull()
    })

    it('does not let a locked older version block a delete', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-22T00:00:00.000Z')
      await lock('v-enrich-1')
      expect(await h.adapter.hasLockedLiveVersion('wf-enrich')).toBe(false)
      // Not the lock's refusal: only being deployed holds it.
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('deployed')
    })

    it('counts a deleted live version as unlocked for a delete', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await lock('v-enrich-1')
      await h.db
        .delete(h.schema.workflowVersions)
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-1'))
      expect(await h.adapter.hasLockedLiveVersion('wf-enrich')).toBe(false)
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('deployed')
    })

    it('does not count a taken-down row as live, even carrying a locked version', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      expect(
        await h.adapter.takeDownDeploymentsOnConnection(
          'wf-enrich',
          'c-a',
          '2026-11-01T00:00:00.000Z',
          'u-ama',
        ),
      ).toBe(true)
      await lock('v-enrich-1')
      expect(await h.adapter.getTakedownTarget('c-a', 'org-acme', 'wf-enrich')).toBeNull()
      expect(await h.adapter.hasLockedLiveVersion('wf-enrich')).toBe(false)
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('deleted')
    })

    it('counts a deploy whose account was deleted as live nowhere', async () => {
      await lock('v-enrich-2')
      await h.db.insert(h.schema.deployments).values({
        id: 'd-no-account',
        workflowId: 'wf-enrich',
        versionId: 'v-enrich-2',
        versionNumber: 2,
        connectionId: null,
        serviceName: 'svc',
        status: 'success',
        createdBy: 'u-ben',
        createdAt: '2026-10-22T00:00:00.000Z',
      })
      expect(await h.adapter.hasLockedLiveVersion('wf-enrich')).toBe(false)
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('deleted')
    })

    it('counts only accounts in the workflow’s organization, as the item’s page does', async () => {
      // A deploy left on another organization's account, as a moved project leaves it.
      await h.adapter.createConnection({
        id: 'c-globex',
        organizationId: 'org-globex',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name: 'Globex prod',
        credentials: '{}',
      })
      await deploy('d-g', 'v-enrich-1', 'c-globex', '2026-10-21T00:00:00.000Z')
      await lock('v-enrich-1')
      expect(await h.adapter.getItemRemoval('wf-enrich', { userId: 'u-ama' })).toMatchObject({
        lockedLive: [],
      })
      expect(await liveLocked('wf-enrich', 'c-globex', 'org-globex')).toBe(false)
      expect(await h.adapter.hasLockedLiveVersion('wf-enrich')).toBe(false)
      expect(await h.adapter.deleteWorkflow('wf-enrich')).toBe('deleted')
    })

    it('answers missing when another delete already removed it', async () => {
      expect(await h.adapter.deleteWorkflow('wf-gone')).toBe('missing')
    })
  })

  describe('what a save may overwrite', () => {
    beforeEach(async () => {
      await versions(3)
    })

    it('a latest version never deployed is saved over', async () => {
      await deploy('d-a2', 'v-enrich-2', 'c-a', '2026-10-21T00:00:00.000Z')
      const latest = await h.adapter.getLatestVersionForSave('wf-enrich')
      expect([latest?.version.id, latest?.everDeployed]).toEqual(['v-enrich-3', false])
    })

    it('a latest version deployed on any account is kept, even after another account rolled back', async () => {
      await deploy('d-a3', 'v-enrich-3', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-b1', 'v-enrich-1', 'c-b', '2026-10-22T00:00:00.000Z')
      expect((await h.adapter.getLatestVersionForSave('wf-enrich'))?.everDeployed).toBe(true)
    })

    it('a latest version taken down everywhere is kept', async () => {
      await deploy('d-a3', 'v-enrich-3', 'c-a', '2026-10-21T00:00:00.000Z')
      await h.adapter.takeDownDeploymentsOnConnection(
        'wf-enrich',
        'c-a',
        '2026-11-01T00:00:00.000Z',
        'u-ama',
      )
      expect((await h.adapter.getLatestVersionForSave('wf-enrich'))?.everDeployed).toBe(true)
    })

    it('a failed deploy of it does not count', async () => {
      await deploy('d-a3', 'v-enrich-3', 'c-a', '2026-10-21T00:00:00.000Z', 'failed')
      expect((await h.adapter.getLatestVersionForSave('wf-enrich'))?.everDeployed).toBe(false)
    })

    it('answers null for a workflow with no versions', async () => {
      expect(await h.adapter.getLatestVersionForSave('wf-draft')).toBeNull()
    })
  })

  describe('what a revert is judged by', () => {
    it("reads the version with the latest version's node count, and not another workflow's", async () => {
      await versions(7, 8)
      const nodes = [{ id: 'a' }, { id: 'b' }]
      await h.db
        .update(h.schema.workflowVersions)
        .set({ ir: JSON.stringify({ nodes }) })
        .where(eq(h.schema.workflowVersions.id, 'v-enrich-8'))
      const got = await h.adapter.getVersionForRevert('wf-enrich', 'v-enrich-7')
      expect([got?.version.id, got?.latestNodes]).toEqual(['v-enrich-7', 2])
      expect(await h.adapter.getVersionForRevert('wf-other', 'v-enrich-7')).toBeNull()
    })

    it('counts no nodes when the latest document has no node list', async () => {
      await versions(7, 8)
      expect((await h.adapter.getVersionForRevert('wf-enrich', 'v-enrich-7'))?.latestNodes).toBe(0)
    })
  })

  describe('which version counts as live for a delete', () => {
    beforeEach(async () => {
      await versions(3)
    })

    it('one live on any account is live; one replaced or taken down is history', async () => {
      await deploy('d-a1', 'v-enrich-1', 'c-a', '2026-10-21T00:00:00.000Z')
      await deploy('d-b2', 'v-enrich-2', 'c-b', '2026-10-22T00:00:00.000Z')
      await deploy('d-b3', 'v-enrich-3', 'c-b', '2026-10-23T00:00:00.000Z')
      const live = async (id: string) =>
        (await h.adapter.getVersionDeleteCheck(id, 'wf-enrich'))?.isLive
      // v1 is older than the newest deploy, but still what A runs.
      expect(await live('v-enrich-1')).toBe(true)
      expect(await live('v-enrich-2')).toBe(false)
      expect(await live('v-enrich-3')).toBe(true)
      await h.adapter.takeDownDeploymentsOnConnection(
        'wf-enrich',
        'c-a',
        '2026-11-01T00:00:00.000Z',
        'u-ama',
      )
      expect(await live('v-enrich-1')).toBe(false)
    })
  })
})
