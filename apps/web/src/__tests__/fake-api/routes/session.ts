import type { ApiScope } from '../../../lib/dashboard-api'
import { workspaceCounts } from '../../fixtures/api/workflows'
import type { FakeApiContext, FakeRequest, RouteTable } from '../types'
import { viewerFixture } from './fixture-lookup'

/** `GET /scope`: the fixtures named by the slugs, or which one isn't there. */
function scopeOf(api: FakeApiContext, req: FakeRequest): ApiScope {
  const { org: orgSlug = '', project: projectSlug, workspace: workspaceSlug } = req.query
  const org = api.data.orgs[orgSlug]
  if (!org) {
    return { found: false, notFound: { kind: 'organization', slug: orgSlug, parent: null } }
  }
  if (!projectSlug) return { found: true, org }
  const project = api.data.projects[`${orgSlug}/${projectSlug}`]
  if (!project) {
    return {
      found: false,
      notFound: { kind: 'project', slug: projectSlug, parent: { name: org.name, slug: org.slug } },
    }
  }
  if (!workspaceSlug) return { found: true, org, project }
  const workspace = api.data.workspaces[`${orgSlug}/${projectSlug}/${workspaceSlug}`]
  if (!workspace) {
    return {
      found: false,
      notFound: {
        kind: 'workspace',
        slug: workspaceSlug,
        parent: { name: project.name, slug: project.slug },
      },
    }
  }
  // Counted at read time, so a page's own writes (a created workflow) show in its scope.
  const counted = api.data.seed.workspaces.some((w) => w.id === workspace.id)
    ? { ...workspace, counts: workspaceCounts(api.data.seed, workspace.id, api.now) }
    : workspace
  return { found: true, org, project, workspace: counted }
}

/** The session's own reads: where a URL points, the org list. */
export function sessionRoutes(api: FakeApiContext): RouteTable {
  return {
    'GET /scope': (req: FakeRequest) => scopeOf(api, req),
    'GET /orgs': () => ({ data: viewerFixture(api.data.orgListings, api.viewer, 'org list') }),
  }
}
