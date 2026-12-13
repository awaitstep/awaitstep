import {
  marketplaceFilters,
  marketplaceSection,
  resourceCounts,
} from '../../fixtures/api/resources'
import { apiError } from '../responses'
import type { FakeApiContext, FakeRequest, RouteTable } from '../types'

/** Resources: the marketplace's filters and sections, the tab counts, and a node change's plain answer. */
export function resourceRoutes(api: FakeApiContext): RouteTable {
  const orgOf = (req: FakeRequest) => api.data.seed.orgs.find((o) => o.slug === req.query.org)
  return {
    'GET /org-page/marketplace/filters': (req: FakeRequest) => {
      const org = orgOf(req)
      return org ? marketplaceFilters(api.data.seed, org.id) : apiError(404, 'Not found')
    },
    'GET /org-page/marketplace/nodes': (req: FakeRequest) => {
      const org = orgOf(req)
      if (!org) return apiError(404, 'Not found')
      return { data: marketplaceSection(api.data.seed, org.id, req.query), nextCursor: null }
    },
    'POST /marketplace/:change': {},
    'GET /resources/counts': (req: FakeRequest) => {
      const org = orgOf(req)
      return org ? resourceCounts(api.data.seed, org.id, api.now) : apiError(404, 'Not found')
    },
  }
}
