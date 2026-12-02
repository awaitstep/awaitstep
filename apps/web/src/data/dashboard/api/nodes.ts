import type { MarketplaceCard } from '@awaitstep/ir'
import type { OrgNode } from '../../../types/dashboard/resources'

// Marketplace cards → the cards on Resources › Nodes. The API has no
// org-built nodes (D-B9-10): every node here is the marketplace's.

export function toOrgNode(card: MarketplaceCard): OrgNode {
  return {
    id: card.id,
    name: card.name,
    ...(card.icon && { icon: card.icon }),
    category: card.category,
    description: card.description,
    version: card.version,
    source: 'marketplace',
    installed: card.installed,
    ...(card.installed && { usage: card.usage ?? 0 }),
    latestVersion: card.latestVersion,
    updateAvailable: card.updateAvailable,
  }
}
