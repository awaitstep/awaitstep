import { describe, expect, it } from 'vitest'
import type { NodeUsage } from '@awaitstep/db'
import { catalogSection, joinCatalog, marketplaceFilters } from '../lib/marketplace-catalog.js'
import type { RegistryIndex, RegistryNodeEntry } from '../lib/remote-node-registry.js'

function entry(id: string, name: string, category: string, latest = '1.0.0'): RegistryNodeEntry {
  return {
    id,
    name,
    description: `${name} node`,
    category,
    tags: ['t'],
    icon: `https://registry.test/${id}.svg`,
    author: 'awaitstep',
    license: 'Apache-2.0',
    providers: ['cloudflare'],
    latest,
    versions: [{ version: latest, checksum: 'x', publishedAt: '2026-01-01T00:00:00Z' }],
  }
}

function own(nodeId: string, version: string, usage = 0, name: string | null = null): NodeUsage {
  return { nodeId, version, name, category: null, description: null, usage }
}

const INDEX: RegistryIndex = {
  version: 1,
  generatedAt: '2026-01-01T00:00:00Z',
  nodes: [
    entry('slack', 'Slack', 'Messaging', '2.4.0'),
    entry('resend', 'Resend', 'Messaging'),
    entry('anthropic', 'Anthropic', 'AI'),
    entry('stripe', 'Stripe', 'Payments'),
  ],
}

const CATALOG = joinCatalog(INDEX, [own('slack', '2.3.0', 6), own('gone', '0.9.0', 2, 'Gone Node')])
const names = (cards: { name: string }[]) => cards.map((c) => c.name)

describe('marketplace catalog', () => {
  it('sends a card its own fields, never the registry’s versions, tags or licence', () => {
    const [slack] = catalogSection(CATALOG, { installed: true, q: 'slack' })
    expect(slack).toEqual({
      id: 'slack',
      name: 'Slack',
      icon: 'https://registry.test/slack.svg',
      category: 'Messaging',
      description: 'Slack node',
      version: '2.3.0',
      latestVersion: '2.4.0',
      installed: true,
      usage: 6,
      updateAvailable: true,
    })
  })

  it('lists an installed node the registry dropped, from its bundle, with no logo', () => {
    const [gone] = catalogSection(CATALOG, { installed: true, q: 'gone' })
    expect(gone).toMatchObject({ id: 'gone', name: 'Gone Node', category: 'Other', usage: 2 })
    expect(gone).not.toHaveProperty('icon')
    expect(gone?.updateAvailable).toBe(false)
  })

  it('counts the Show pills and each category over the whole catalog', () => {
    expect(marketplaceFilters(CATALOG, null)).toEqual({
      counts: { all: 5, installed: 2, available: 3 },
      categories: [
        { name: 'AI', count: 1 },
        { name: 'Messaging', count: 2 },
        { name: 'Other', count: 1 },
        { name: 'Payments', count: 1 },
      ],
      chosenRegistry: null,
    })
  })

  it.each([
    [{ installed: false }, ['Anthropic', 'Resend', 'Stripe']],
    [{ installed: true }, ['Gone Node', 'Slack']],
    [{ installed: false, category: 'Messaging' }, ['Resend']],
    [{ installed: false, q: '  RES ' }, ['Resend']],
    [{ installed: false, after: { name: 'Anthropic', id: 'anthropic' } }, ['Resend', 'Stripe']],
  ])('gives the section %o by name: %o', (query, expected) => {
    expect(names(catalogSection(CATALOG, query))).toEqual(expected)
  })

  it('orders names as read, case and accents aside, and pages on from the same place', () => {
    const catalog = joinCatalog(
      {
        ...INDEX,
        nodes: [
          entry('zendesk', 'Zendesk', 'Support'),
          entry('airtable', 'airtable', 'Data'),
          entry('emoji', 'Émoji', 'Fun'),
          entry('bolt', 'Bolt', 'Data'),
        ],
      },
      [],
    )
    const all = catalogSection(catalog, { installed: false })
    expect(names(all)).toEqual(['airtable', 'Bolt', 'Émoji', 'Zendesk'])
    expect(names(catalogSection(catalog, { installed: false, after: all[1] }))).toEqual([
      'Émoji',
      'Zendesk',
    ])
  })
})
