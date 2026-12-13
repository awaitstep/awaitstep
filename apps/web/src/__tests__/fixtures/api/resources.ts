import type { MarketplaceCard, MarketplaceFilters } from '@awaitstep/ir'
import type { ApiResourceCounts } from '../../../lib/dashboard-api'
import type { SeedDb } from '../seed/rows'
import { orgVariables } from './variables'

// Resources: the marketplace's filter bar and card sections, and the tab
// counts (`GET /resources/counts`), projected from the seed. One page each.

function cards(seed: SeedDb, orgId: string): MarketplaceCard[] {
  return seed.nodes
    .filter((n) => n.orgId === orgId)
    .map((n) => {
      const installed = n.installedVersion !== null
      const version = n.installedVersion ?? n.latestVersion
      return {
        id: n.id,
        name: n.name,
        description: n.description,
        category: n.category,
        version,
        latestVersion: n.latestVersion,
        installed,
        usage: installed ? n.usage : null,
        updateAvailable: installed && version !== n.latestVersion,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function marketplaceFilters(seed: SeedDb, orgId: string): MarketplaceFilters {
  const all = cards(seed, orgId)
  const installed = all.filter((c) => c.installed).length
  const categories = [...new Set(all.map((c) => c.category))].sort((a, b) => a.localeCompare(b))
  return {
    counts: { all: all.length, installed, available: all.length - installed },
    categories: categories.map((name) => ({
      name,
      count: all.filter((c) => c.category === name).length,
    })),
    chosenRegistry: null,
  }
}

export function marketplaceSection(
  seed: SeedDb,
  orgId: string,
  query: { section?: string; category?: string; q?: string },
): MarketplaceCard[] {
  const term = query.q?.toLowerCase()
  return cards(seed, orgId).filter(
    (c) =>
      c.installed === (query.section === 'installed') &&
      (!query.category || c.category === query.category) &&
      (!term || c.name.toLowerCase().includes(term)),
  )
}

export function resourceCounts(seed: SeedDb, orgId: string, now: Date): ApiResourceCounts {
  return {
    installedNodes: seed.nodes.filter((n) => n.orgId === orgId && n.installedVersion !== null)
      .length,
    variables: orgVariables(seed, orgId, now).data.length,
  }
}
