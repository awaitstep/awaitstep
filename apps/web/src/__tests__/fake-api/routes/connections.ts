import { orgAccounts, orgConnections } from '../../fixtures/api/connections'
import { apiError } from '../responses'
import type { FakeApiContext, FakeRequest, RouteTable } from '../types'

/** The org's accounts, as the extension hooks read them. */
export function connectionRoutes(api: FakeApiContext): RouteTable {
  const seed = () => api.data.seed
  const orgOf = (req: FakeRequest) => seed().orgs.find((o) => o.slug === req.query.org)
  return {
    'GET /oauth/cloudflare/status': { enabled: true },
    'GET /connections': (req: FakeRequest) => {
      const org = orgOf(req)
      if (!org) return apiError(404, 'Not found')
      return { data: orgConnections(seed(), org.id, req.query.project), nextCursor: null }
    },
    'GET /connections/accounts': (req: FakeRequest) => {
      const org = orgOf(req)
      return org
        ? { data: orgAccounts(seed(), org.id), nextCursor: null }
        : apiError(404, 'Not found')
    },
  }
}
