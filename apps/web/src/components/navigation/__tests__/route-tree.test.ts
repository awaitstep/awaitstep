import { createMemoryHistory, createRouter, isNotFound } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { routeTree } from '../../../routeTree.gen'
import {
  ACCOUNT_PAGES,
  ITEM_PAGES,
  ORG_PAGES,
  ORG_SETTINGS_PAGES,
  PROJECT_PAGES,
  RESERVED_SLUGS,
  isReservedSlug,
  WORKSPACE_PAGES,
  accountPath,
  dashboardPath,
  invitePath,
  orgPath,
  orgSettingsPath,
  projectPath,
  projectPagePath,
  projectWorkspacesPath,
  workspacePath,
} from '../../../lib/dashboard-paths'

const router = createRouter({ routeTree })
const SALES = { org: 'acme', project: 'project-101', workspace: 'sales' }

/** The route a path would render, or null when only the not-found fallback matches. */
function leafRoute(path: string): string | null {
  const matches = router.matchRoutes(path)
  const leaf = matches[matches.length - 1]
  return leaf && leaf.routeId !== '__root__' ? leaf.routeId : null
}

describe('dashboard route tree', () => {
  it('sends extension pages to their two catch-all routes and nothing else', () => {
    expect(leafRoute('/acme/settings/ext/x/usage')).toBe('/_authed/$org/settings/ext/$')
    expect(leafRoute('/acme/project-101/sales/ext/x/history/r_1')).toBe(
      '/_authed/$org/$project/$workspace/ext/$',
    )
    // Built-in neighbours keep their own routes.
    expect(leafRoute('/acme/settings/general')).toBe('/_authed/$org/settings/general')
    expect(leafRoute('/acme/project-101/sales/runs')).toBe('/_authed/$org/$project/$workspace/runs')
    expect(leafRoute('/acme/project-101/ext/x')).not.toContain('/ext/$')
  })

  const paths = [
    ...ORG_PAGES.map((page) => orgPath('acme', page)),
    ...ORG_SETTINGS_PAGES.map((page) => orgSettingsPath('acme', page)),
    projectWorkspacesPath(SALES),
    ...PROJECT_PAGES.map((page) => projectPagePath(SALES, page)),
    ...WORKSPACE_PAGES.map((page) => workspacePath(SALES, page)),
  ]

  it.each(paths)('has a page route for %s', (path) => {
    // `/{org}/{project}/settings` is an index route: its id keeps the trailing slash.
    const routeId = leafRoute(path)?.replace(/\/$/, '')
    expect(routeId).toBe(
      `/_authed${path.replace('/acme', '/$org').replace('/project-101', '/$project').replace('/sales', '/$workspace')}`,
    )
  })

  it('has landing routes for the bare scope URLs and the entry pages', () => {
    expect(leafRoute('/acme')).toBe('/_authed/$org/')
    expect(leafRoute('/acme/settings')).toBe('/_authed/$org/settings/')
    expect(leafRoute(projectPath(SALES))).toBe('/_authed/$org/$project/')
    expect(leafRoute('/acme/project-101/settings')).toBe('/_authed/$org/$project/settings/')
    expect(leafRoute('/acme/project-101/sales')).toBe('/_authed/$org/$project/$workspace/')
    expect(leafRoute(dashboardPath())).toBe('/_authed/dashboard')
    expect(leafRoute(invitePath('abc'))).toBe('/invite/$token')
  })

  it('serves the org-less pages at top level, under the _orgless layout', () => {
    for (const page of ACCOUNT_PAGES) {
      expect(leafRoute(accountPath(page))).toBe(`/_authed/_orgless/account/${page}`)
    }
    expect(leafRoute('/account')).toBe('/_authed/_orgless/account/')
    expect(leafRoute('/api-playground')).toBe('/_authed/_orgless/api-playground')
  })

  it('still answers stale /{org}/account links (they redirect to the top-level pages)', () => {
    expect(leafRoute('/acme/account')).toBe('/_authed/$org/account/')
    expect(leafRoute('/acme/account/profile')).toBe('/_authed/$org/account/profile')
    expect(leafRoute('/acme/account/sessions')).toBe('/_authed/$org/account/sessions')
  })

  // `api` has no web route: the same origin proxies /api to the API server.
  // `invite` has no page of its own, only /invite/$token (below).
  // The old top-level pages are retired but stay reserved: `/$org` still
  // matches them, and its beforeLoad sends a reserved slug to not-found.
  const retiredOrgSlugs = ['connections', 'runs', 'settings', 'workflows']
  const routedOrgSlugs = RESERVED_SLUGS.org.filter(
    (slug) => slug !== 'api' && slug !== 'invite' && !retiredOrgSlugs.includes(slug),
  )

  it.each(routedOrgSlugs)('lets no org be called "%s": another route owns its URL', (slug) => {
    expect(leafRoute(`/${slug}`)).not.toBe('/_authed/$org/')
  })

  it('reserves every fixed top-level page, so no org can take its URL', () => {
    const topLevel = Object.values(router.routesById)
      .map((route) => route.fullPath.replace(/\/$/, ''))
      .filter((path) => /^\/[a-z][a-z0-9-]*$/.test(path))
    expect(topLevel).toContain('/welcome')
    for (const path of new Set(topLevel)) {
      expect(isReservedSlug('org', path.slice(1)), path).toBe(true)
    }
  })

  it('keeps the retired top-level pages out of the org namespace', () => {
    for (const slug of retiredOrgSlugs) {
      expect(isReservedSlug('org', slug), slug).toBe(true)
      expect(leafRoute(`/${slug}`), slug).toBe('/_authed/$org/')
    }
  })

  it('has no legacy workflow or run redirect routes', () => {
    for (const path of ['/workflows/wf_1', '/workflows/wf_1/editor', '/runs/run_1']) {
      for (const match of router.matchRoutes(path)) {
        expect(match.routeId).not.toMatch(/^\/_authed\/(workflows|runs)/)
      }
    }
    expect(leafRoute('/invite/projects')).toBe('/invite/$token')
  })

  // `items` stays reserved from the retired `/{org}/items/{id}` placeholder: it names no page.
  it.each(RESERVED_SLUGS.project.filter((slug) => slug !== 'items'))(
    'lets no project be called "%s"',
    (slug) => {
      expect(leafRoute(`/acme/${slug}`)).not.toBe('/_authed/$org/$project/')
    },
  )

  it('opens a workflow’s editor under its workspace, beside the Workflows page', () => {
    expect(leafRoute('/acme/project-101/sales/workflows/wf_1')).toBe(
      '/_authed/$org/$project/$workspace/workflows_/$id/',
    )
    expect(leafRoute('/acme/project-101/sales/workflows')).toBe(
      '/_authed/$org/$project/$workspace/workflows',
    )
  })

  it('puts a workflow’s own pages and its runs beside its editor, under one layout', () => {
    const base = '/acme/project-101/sales/workflows/wf_1'
    const layout = '/_authed/$org/$project/$workspace/workflows_/$id'
    // The tabs share a layout that keeps their head while the tab changes; Deploy heads itself.
    for (const page of ITEM_PAGES) {
      const under = page === 'deploy' ? layout : `${layout}/_tabs`
      expect(leafRoute(`${base}/${page}`)).toBe(`${under}/${page}${page === 'runs' ? '/' : ''}`)
    }
    expect(leafRoute(`${base}/runs/run_9`)).toBe(`${layout}/runs/$runId`)
    // Every one of them is under the layout that keeps API calls on the URL's project.
    for (const path of [base, `${base}/overview`, `${base}/runs/run_9`]) {
      expect(router.matchRoutes(path).map((m) => m.routeId)).toContain(layout)
    }
  })

  it('lets no workspace take a project page’s name', () => {
    expect(leafRoute('/acme/project-101/workspaces')).toBe('/_authed/$org/$project/workspaces')
    expect(leafRoute('/acme/project-101/members')).toBe('/_authed/$org/$project/members')
    expect(leafRoute('/acme/project-101/settings')).toBe('/_authed/$org/$project/settings/')
  })

  it('keeps the old Settings → Workspaces URL, which forwards to the project’s page', () => {
    expect(leafRoute('/acme/project-101/settings/workspaces')).toBe(
      '/_authed/$org/$project/settings/workspaces',
    )
  })
})

describe('dashboard route guards', () => {
  type BeforeLoad = (ctx: { params: { org: string } }) => void
  const beforeLoad = router.routesById['/_authed/$org'].options.beforeLoad as unknown as BeforeLoad

  function thrownBy(org: string): unknown {
    try {
      beforeLoad({ params: { org } })
      return null
    } catch (error) {
      return error
    }
  }

  it.each(['dashboard', 'workflows', 'settings', 'api'])(
    'sends a URL under the reserved slug "%s" to the app’s 404, not an org page',
    (slug) => {
      expect(isNotFound(thrownBy(slug))).toBe(true)
    },
  )

  it('lets an ordinary slug through to the org lookup', () => {
    expect(thrownBy('acme')).toBeNull()
    expect(thrownBy('setings')).toBeNull()
  })
})

describe('dashboard search params', () => {
  function routerAt(path: string) {
    return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) })
  }

  it('carries no ?mock or ?as from /dashboard into an org: the app has no dummy session', () => {
    const location = routerAt('/dashboard?as=priya&mock=viewer').buildLocation({
      to: '/$org/projects',
      params: { org: 'acme' },
    })
    expect(location.search).toEqual({})
  })

  it('lets a switcher’s ?new reach the page, without carrying it to the next one', () => {
    const router = routerAt('/acme/project-101/sales/runs')
    const toDialog = router.buildLocation({
      to: '/$org/projects',
      params: { org: 'acme' },
      search: { new: 'project' },
    })
    expect(toDialog.search).toEqual({ new: 'project' })
    const onward = routerAt('/acme/projects?new=project').buildLocation({
      to: '/$org/audit',
      params: { org: 'acme' },
    })
    expect(onward.search).toEqual({})
  })

  it('carries nothing across a page change inside the dashboard', () => {
    const location = routerAt('/acme/audit?as=daniel&page=2').buildLocation({
      to: '/$org/$project/$workspace/runs',
      params: { org: 'acme', project: 'project-101', workspace: 'sales' },
    })
    expect(location.search).toEqual({})
  })
})
