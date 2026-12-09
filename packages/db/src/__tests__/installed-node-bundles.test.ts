import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// The bundles a node registry is built from: named ones for a prepare, all of
// them for the palette, in one statement and never a page of them.

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('installed node bundles on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const install = (organizationId: string, nodeId: string) =>
    h.adapter.installNode({
      id: `i-${nodeId}-${organizationId}`,
      organizationId,
      nodeId,
      version: '1.0.0',
      bundle: JSON.stringify({ definition: { id: nodeId } }),
      installedBy: 'u-ama',
    })

  const idsOf = (rows: { bundle: string }[]) =>
    rows.map((row) => (JSON.parse(row.bundle) as { definition: { id: string } }).definition.id)

  it('reads only the nodes named, of this organization, and only their bundles', async () => {
    await install('org-acme', 'slack')
    await install('org-acme', 'stripe')
    await install('org-acme', 'resend')
    await install('org-globex', 'slack')
    await install('org-globex', 'twilio')

    const named = await h.adapter.listInstalledNodeBundles('org-acme', [
      'slack',
      'resend',
      'twilio',
      'not-installed',
    ])
    // Only the bundle is read: it names its node.
    expect(named.map((row) => Object.keys(row))).toEqual([['bundle'], ['bundle']])
    expect(idsOf(named).sort()).toEqual(['resend', 'slack'])
  })

  it('reads none when no node is named, and every one when no names are given', async () => {
    await install('org-acme', 'slack')
    await install('org-acme', 'stripe')
    await install('org-globex', 'twilio')

    expect(await h.adapter.listInstalledNodeBundles('org-acme', [])).toEqual([])
    const all = await h.adapter.listInstalledNodeBundles('org-acme')
    expect(idsOf(all).sort()).toEqual(['slack', 'stripe'])
  })

  it('installs a node once: a second install of it writes nothing and says so', async () => {
    expect(await install('org-acme', 'slack')).toMatchObject({ nodeId: 'slack', version: '1.0.0' })
    const again = await h.adapter.installNode({
      id: 'i-second',
      organizationId: 'org-acme',
      nodeId: 'slack',
      version: '2.0.0',
      bundle: JSON.stringify({ definition: { id: 'slack', name: 'Other' } }),
      installedBy: 'u-ben',
    })
    expect(again).toBeNull()
    expect(await h.adapter.getInstalledNodeVersion('org-acme', 'slack')).toBe('1.0.0')
    expect(await h.count('installed_nodes')).toBe(1)
    // Another organization's install of the same node is its own.
    expect(await install('org-globex', 'slack')).not.toBeNull()
  })

  it('updates only this organization’s install and answers it without the bundle', async () => {
    await install('org-acme', 'slack')
    await install('org-globex', 'slack')
    const bundle = JSON.stringify({ definition: { id: 'slack', name: 'Slack' } })
    const updated = await h.adapter.updateInstalledNodeBundle('org-acme', 'slack', {
      version: '1.1.0',
      bundle,
    })
    expect(updated).toEqual({
      id: 'i-slack-org-acme',
      nodeId: 'slack',
      version: '1.1.0',
      installedBy: 'u-ama',
      installedAt: expect.any(String),
      updatedAt: expect.any(String),
    })
    // The bundle is written, and read where a node is built from it.
    expect(await h.adapter.listInstalledNodeBundles('org-acme', ['slack'])).toEqual([{ bundle }])
    // The list answers the same six columns.
    expect((await h.adapter.listInstalledNodes('org-acme')).data).toEqual([updated])
    expect(await h.adapter.getInstalledNodeVersion('org-globex', 'slack')).toBe('1.0.0')
    // Not installed: nothing is written, and it says so.
    expect(
      await h.adapter.updateInstalledNodeBundle('org-acme', 'stripe', { version: '2.0.0', bundle }),
    ).toBeNull()
    expect(await h.adapter.getInstalledNodeVersion('org-acme', 'stripe')).toBeNull()
  })

  it('uninstalls only this organization’s install and answers what it was', async () => {
    await install('org-acme', 'slack')
    await install('org-globex', 'slack')
    await h.adapter.updateInstalledNodeBundle('org-acme', 'slack', {
      version: '1.2.0',
      bundle: JSON.stringify({ definition: { id: 'slack', name: 'Slack' } }),
    })
    expect(await h.adapter.uninstallNode('org-acme', 'slack')).toEqual({
      version: '1.2.0',
      name: 'Slack',
    })
    expect(await h.adapter.uninstallNode('org-acme', 'slack')).toBeNull()
    // A bundle that does not name its node answers no name.
    expect(await h.adapter.uninstallNode('org-globex', 'slack')).toEqual({
      version: '1.0.0',
      name: null,
    })
    expect(await h.count('installed_nodes')).toBe(0)
  })

  it('comes newest install first, as the list orders them', async () => {
    await install('org-acme', 'older')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await install('org-acme', 'newer')
    expect(idsOf(await h.adapter.listInstalledNodeBundles('org-acme'))).toEqual(['newer', 'older'])
  })

  it('is not cut at a page: more installed nodes than a list page holds all come back', async () => {
    const ids = Array.from({ length: 105 }, (_, i) => `node-${String(i).padStart(3, '0')}`)
    for (const id of ids) await install('org-acme', id)

    const all = await h.adapter.listInstalledNodeBundles('org-acme')
    expect(idsOf(all).sort()).toEqual(ids)
    const named = await h.adapter.listInstalledNodeBundles('org-acme', ids)
    expect(named).toHaveLength(105)
  })
})
