import { orgKeys, projectKeys, workspaceKeyCounts, workspaceKeys } from '../../fixtures/api/keys'
import { apiError } from '../responses'
import type { FakeApiContext, FakeRequest, RouteTable } from '../types'

/** Access keys at the org, a project or a workspace: what each settings page lists. */
export function keyRoutes(api: FakeApiContext): RouteTable {
  const seed = () => api.data.seed
  return {
    // The created key and its secret, shown once: `ask_` and forty characters.
    'POST /api-keys': (req: FakeRequest) => {
      const body = req.body as {
        name: string
        level: string
        permissions: unknown
        expiresAt: string | null
      }
      return {
        id: 'key_new',
        level: body.level,
        name: body.name,
        keyPrefix: 'ask_Nw8kTq2z',
        keySuffix: 'f00d',
        permissions: body.permissions,
        createdBy: api.viewer,
        createdByName: null,
        createdAt: api.now.toISOString(),
        lastUsedAt: null,
        expiresAt: body.expiresAt,
        projects: [],
        workspaces: [],
        key: `ask_${'Nw8kTq2zLm5xRb7cVd9fHj3kPq6sTu1wXy4zAb8c'}`,
      }
    },
    'PATCH /api-keys/:id': (req: FakeRequest) => ({ id: req.params.id }),
    // The same key with a new secret, shown once.
    'POST /api-keys/:id/regenerate': (req: FakeRequest) => {
      const key = seed().keys.find((k) => k.id === req.params.id)
      if (!key) return apiError(404, 'Not found')
      return {
        id: key.id,
        name: key.name,
        level: key.level,
        permissions: key.permissions,
        key: `ask_${'Rg2kTq2zLm5xRb7cVd9fHj3kPq6sTu1wXy4zAb8c'}`,
      }
    },
    'GET /org-page/keys': (req: FakeRequest) => {
      const org = seed().orgs.find((o) => o.slug === req.query.org)
      return org ? orgKeys(seed(), org.id, api.now) : apiError(404, 'Not found')
    },
    'GET /projects/:id/page/keys/own': (req: FakeRequest) =>
      projectKeys(seed(), req.params.id!, 'own', api.now),
    'GET /projects/:id/page/keys/reaching': (req: FakeRequest) =>
      projectKeys(seed(), req.params.id!, 'reaching', api.now),
    'GET /projects/:id/page/keys/workspaces': (req: FakeRequest) => ({
      data: workspaceKeyCounts(seed(), req.params.id!),
    }),
    'GET /workspaces/:id/page/keys/own': (req: FakeRequest) =>
      workspaceKeys(seed(), req.params.id!, 'own', api.now),
    'GET /workspaces/:id/page/keys/shared': (req: FakeRequest) =>
      workspaceKeys(seed(), req.params.id!, 'shared', api.now),
    'GET /workspaces/:id/page/keys/project': (req: FakeRequest) =>
      workspaceKeys(seed(), req.params.id!, 'project', api.now),
  }
}
