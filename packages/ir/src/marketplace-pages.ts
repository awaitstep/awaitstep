// Resources › Nodes and the canvas marketplace, as the dashboard reads them.

/** A node's card: the registry's entry joined with the organization's install. */
export interface MarketplaceCard {
  id: string
  name: string
  /** The registry's logo URL; absent for a node the registry no longer lists. */
  icon?: string
  category: string
  description: string
  /** The installed version, or the latest when not installed. */
  version: string
  latestVersion: string
  installed: boolean
  /** Workflows using it in their current version; null when not installed. */
  usage: number | null
  updateAvailable: boolean
}

/** The filter bar: the Show pills' counts, the categories with theirs, and the registry. */
export interface MarketplaceFilters {
  counts: { all: number; installed: number; available: number }
  /** A to Z, each with how many nodes carry it. */
  categories: { name: string; count: number }[]
  /** A registry chosen while running (over the configured one); null for the configured one. */
  chosenRegistry: string | null
}
