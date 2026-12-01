import { workspacePeople } from '../../fixtures/api/members'
import type { FakeApiContext, FakeRequest, RouteTable } from '../types'

/** Who can open a place: the reads the pages draw people from. */
export function memberRoutes(api: FakeApiContext): RouteTable {
  return {
    'GET /workspaces/:id/members': (req: FakeRequest) => ({
      data: workspacePeople(api.data.seed, req.params.id!),
    }),
  }
}
