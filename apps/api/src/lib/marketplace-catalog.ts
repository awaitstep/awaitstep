import type { NodeUsage } from '@awaitstep/db'
import type { MarketplaceCard, MarketplaceFilters } from '@awaitstep/ir'
import type { RegistryIndex, RegistryNodeEntry } from './remote-node-registry.js'

/** A registry node, or an installed one it no longer lists, with the org's install. */
export interface CatalogEntry {
  node: RegistryNodeEntry
  own: NodeUsage | undefined
  inRegistry: boolean
}

/**
 * The registry's nodes joined with the organization's installs, then the
 * installed nodes the registry no longer lists (from their bundles, so they
 * can still be removed).
 */
export function joinCatalog(index: RegistryIndex, installed: NodeUsage[]): CatalogEntry[] {
  const ownById = new Map(installed.map((n) => [n.nodeId, n]))
  const listed = new Set(index.nodes.map((node) => node.id))
  const orphans = installed
    .filter((own) => !listed.has(own.nodeId))
    .map((own): CatalogEntry => ({
      node: {
        id: own.nodeId,
        name: own.name ?? own.nodeId,
        description: own.description ?? '',
        category: own.category ?? 'Other',
        tags: [],
        author: '',
        license: '',
        providers: [],
        latest: own.version,
        versions: [],
      },
      own,
      inRegistry: false,
    }))
  return [
    ...index.nodes.map((node) => ({ node, own: ownById.get(node.id), inRegistry: true })),
    ...orphans,
  ]
}

export function marketplaceCard({ node, own }: CatalogEntry): MarketplaceCard {
  const version = own?.version ?? node.latest
  return {
    id: node.id,
    name: node.name,
    ...(node.icon && { icon: node.icon }),
    category: node.category,
    description: node.description,
    version,
    latestVersion: node.latest,
    installed: own !== undefined,
    usage: own?.usage ?? null,
    updateAvailable: own !== undefined && version !== node.latest,
  }
}

export function marketplaceFilters(
  catalog: CatalogEntry[],
  chosenRegistry: string | null,
): MarketplaceFilters {
  const installed = catalog.filter((e) => e.own).length
  const byCategory = new Map<string, number>()
  for (const { node } of catalog) {
    byCategory.set(node.category, (byCategory.get(node.category) ?? 0) + 1)
  }
  return {
    counts: { all: catalog.length, installed, available: catalog.length - installed },
    categories: [...byCategory]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    chosenRegistry,
  }
}

export interface CatalogQuery {
  installed: boolean
  category?: string
  q?: string
  /** Where the last page stopped: its last card's name and id. */
  after?: { name: string; id: string }
}

/**
 * One section's cards, by name then id. The catalog is the registry's index
 * (fetched and cached by the API, not a table), so it is filtered here.
 */
export function catalogSection(catalog: CatalogEntry[], query: CatalogQuery): MarketplaceCard[] {
  const term = query.q?.trim().toLowerCase()
  const after = query.after
  return catalog
    .filter(
      ({ node, own }) =>
        (own !== undefined) === query.installed &&
        (!query.category || node.category === query.category) &&
        (!term || node.name.toLowerCase().includes(term)),
    )
    .map(marketplaceCard)
    .sort((a, b) => compareKey(a, b))
    .filter((card) => !after || compareKey(card, after) > 0)
}

// By name as a person reads it (case and accents aside), the id breaking ties:
// a total order, so the cursor lands where the last page stopped.
const BY_NAME = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

function compareKey(a: { name: string; id: string }, b: { name: string; id: string }): number {
  return BY_NAME.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}
