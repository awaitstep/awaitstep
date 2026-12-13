import type { MarketplaceFilters } from '@awaitstep/ir'

/** The Show pills: everything, what's installed, or what the marketplace still offers. */
export type NodeShow = 'all' | 'installed' | 'available'

/** `All`, or one of the categories the catalog has. */
export type NodeCategory = string

/** The Category select's options: All, then each category the server counted, A to Z. */
export function categoryOptions(
  filters: Pick<MarketplaceFilters, 'counts' | 'categories'>,
): { value: NodeCategory; label: string; count: number }[] {
  return [
    { value: 'All', label: 'All', count: filters.counts.all },
    ...filters.categories.map((c) => ({ value: c.name, label: c.name, count: c.count })),
  ]
}

/** Which card sections the Show pill leaves on the page. */
export function shownSections(show: NodeShow): { installed: boolean; available: boolean } {
  return { installed: show !== 'available', available: show !== 'installed' }
}
