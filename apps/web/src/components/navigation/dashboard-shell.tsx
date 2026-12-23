import type { ReactNode } from 'react'
import { useLocation, useMatches, useNavigate, useSearch } from '@tanstack/react-router'
import { useViewer } from '../../data/dashboard/session'
import { PlaceContext } from '../../data/dashboard/place'
import { useScope } from '../../data/dashboard/workspaces'
import { dashboardPath, orgPath, projectPath, withOverlay } from '../../lib/dashboard-paths'
import { useThemeStore } from '../../stores/theme-store'
import type { NotFound, ScopeLookup, ScopeSlugs } from '../../types/dashboard/scope'
import { LoadError } from '../ui/load-error'
import { NotFoundView } from '../ui/not-found-view'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { PageBody } from '../shell/page-intro'
import { DashboardOverlays } from '../inbox/dashboard-overlays'
import { GlobalShortcuts } from '../shortcuts/global-shortcuts'
import { useFramedPage } from '../workflow-detail/use-framed-page'
import { useDisabledFeatures } from '../../lib/feature-switches'
import { useEnabledExtensions } from '../../extensions/registry'
import { pageUnavailable, type DashboardPage } from './dashboard-page'
import { ScopeRecheck } from './scope-recheck'
import type { DashboardSearch } from './dashboard-providers'
import { DashboardFrame, type FrameScope } from './dashboard-frame'
import { useSettledFrame } from './use-settled-frame'
import { useUrlSlugs } from './use-url-slugs'

function useScopeSlugs(): ScopeSlugs {
  const slugs = useUrlSlugs()
  return { ...slugs, org: slugs.org! }
}

/** The page the deepest matched route declares, if any. */
export function useDashboardPage(): DashboardPage | null {
  const matches = useMatches()
  const declared = matches.map((match) => match.staticData.dashboardPage).filter(Boolean)
  return declared[declared.length - 1] ?? null
}

function frameScope(slugs: ScopeSlugs, lookup: ScopeLookup | undefined): FrameScope {
  const found = lookup?.found ? lookup : null
  const org = found?.org.org
  const project = found?.project?.project
  const workspace = found?.workspace?.workspace
  return {
    slugs,
    org: {
      name: org?.name ?? slugs.org,
      initial: org?.initial ?? slugs.org.charAt(0).toUpperCase(),
      logo: org?.logo ?? null,
    },
    project: project && { name: project.name, initial: project.initial },
    workspace: workspace && {
      name: workspace.name,
      initial: workspace.initial,
      colour: workspace.colour,
    },
  }
}

/**
 * The new dashboard's frame around every page, and its one scope gate: it
 * resolves every slug in the URL at once, and shows the page only when the
 * viewer can open all of them. Missing and hidden scopes look the same.
 */
export function DashboardShell({ children }: { children: ReactNode }) {
  const slugs = useScopeSlugs()
  const declaredPage = useDashboardPage()
  const scope = useScope(slugs)
  const page = useFramedPage(declaredPage, scope.data)
  const viewer = useViewer()
  const { theme, setTheme } = useThemeStore()
  const { pathname, href } = useLocation()
  const search = useSearch({ strict: false }) as DashboardSearch
  const navigate = useNavigate()
  const disabled = useDisabledFeatures()
  const extensions = useEnabledExtensions()

  // A new history entry, as opening one is: Back reopens it rather than standing still.
  function handleCloseOverlay() {
    void navigate({ href: withOverlay(href, null) })
  }

  function handleToggleTheme() {
    setTheme(theme === 'dark' ? 'light' : 'dark')
  }

  function handleRetry() {
    void scope.refetch()
  }

  const found = scope.data?.found === true
  const notFound = scope.data && !scope.data.found ? scope.data.notFound : null
  // A page the instance switches off (or Integrations with nothing to draw it)
  // is not there: it never mounts, so it fetches nothing and announces nothing.
  const switchedOff = declaredPage !== null && pageUnavailable(declaredPage, disabled, extensions)

  // What every page below reads ids and permissions from: resolved here, once.
  const place = scope.data?.found ? scope.data : null

  const next = { scope: frameScope(slugs, scope.data), page: found && !switchedOff ? page : null }
  const inEditor = found && declaredPage?.kind === 'editor'
  const settled = useSettledFrame(next, scope.isPending || inEditor)
  const frame = settled ?? next

  // The editor fills the screen itself once its scope is found; sample items
  // get the framed placeholder instead.
  if (inEditor)
    return (
      <PlaceContext.Provider value={place}>
        <ScopeRecheck key={pathname} slugs={slugs} />
        {children}
        <GlobalShortcuts slugs={slugs} overlayBase={orgPath(slugs.org)} />
      </PlaceContext.Provider>
    )

  let content: ReactNode
  if (scope.isPending) content = <ScopeLoading />
  else if (scope.isError)
    content = (
      <PageBody>
        <LoadError
          title="We couldn’t open this page"
          detail="Something went wrong while looking up where you are. Nothing was changed."
          onRetry={handleRetry}
          retrying={scope.isFetching}
        />
      </PageBody>
    )
  else if (notFound) content = <ScopeNotFound notFound={notFound} slugs={slugs} path={pathname} />
  else if (switchedOff) content = <PageNotFound />
  else content = children

  return (
    <PlaceContext.Provider value={place}>
      <ScopeRecheck key={pathname} slugs={slugs} />
      <DashboardFrame
        scope={frame.scope}
        page={frame.page}
        resolving={settled === null}
        viewer={viewer.data ?? null}
        here={href}
        inboxOpen={search.open === 'inbox' || (page?.kind === 'org' && page.page === 'inbox')}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      >
        {content}
        <GlobalShortcuts slugs={slugs} overlayBase={href} />
        {found && (
          <DashboardOverlays org={slugs.org} open={search.open} onClose={handleCloseOverlay} />
        )}
      </DashboardFrame>
    </PlaceContext.Provider>
  )
}

function ScopeLoading() {
  return (
    <PageBody>
      <LoadingRegion label="Loading">
        <Bone className="h-8 w-56" />
        <Bone className="h-4 w-96 max-w-full" />
      </LoadingRegion>
    </PageBody>
  )
}

interface ScopeNotFoundProps {
  notFound: NotFound
  slugs: ScopeSlugs
  path: string
}

/** The same page whether the scope is missing or hidden from the viewer. */
export function ScopeNotFound({ notFound, slugs, path }: ScopeNotFoundProps) {
  const backToProjects = { label: 'Back to projects', href: orgPath(slugs.org) }
  const links =
    notFound.kind === 'organization'
      ? { primary: { label: 'Go to your organizations', href: dashboardPath() } }
      : notFound.kind === 'workspace' && notFound.parent
        ? {
            primary: {
              label: `Open ${notFound.parent.name}`,
              href: projectPath({ org: slugs.org, project: notFound.parent.slug }),
            },
            secondary: backToProjects,
          }
        : { primary: backToProjects }
  return (
    <PageBody>
      <NotFoundView
        kind={notFound.kind}
        name={notFound.slug}
        parentName={notFound.parent?.name}
        path={path}
        {...links}
      />
    </PageBody>
  )
}

/** A dashboard URL that names no page, e.g. `/acme/project-101/sales/nope`. */
export function PageNotFound() {
  return <PageNotFoundIn org={useScopeSlugs().org} />
}

/** Page-not-found with its way back to `org`'s projects: for a page whose URL names no org. */
export function PageNotFoundIn({ org }: { org: string }) {
  const { pathname } = useLocation()
  const name = pathname.split('/').filter(Boolean).pop() ?? ''
  return (
    <PageBody>
      <NotFoundView
        kind="page"
        name={name}
        path={pathname}
        primary={{ label: 'Back to projects', href: orgPath(org) }}
      />
    </PageBody>
  )
}
