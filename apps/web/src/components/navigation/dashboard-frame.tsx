import type { ReactNode } from 'react'
import type { Theme } from '../../lib/theme'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import type { WorkspaceColour } from '../ui/workspace-colour'
import { useRailMarkers } from '../../data/dashboard/inbox'
import { orgPath } from '../../lib/dashboard-paths'
import { AssistantDock } from '../assistant/assistant-dock'
import { AppShell } from '../shell/app-shell'
import { MobileHeader, MobileOrgButton, MobileTabBar } from '../shell/mobile-nav'
import { RailAccountButton } from '../shell/rail-item'
import { RailIcons } from '../shell/rail-icons'
import { ThemeToggle } from '../shell/theme-toggle'
import { TopBar } from '../shell/top-bar'
import { Bone } from '../ui/skeletons'
import { useEnabledExtensions } from '../../extensions/registry'
import { appNotices } from '../../extensions/account-pages'
import { useDisabledFeatures } from '../../lib/feature-switches'
import type { DashboardPage } from './dashboard-page'
import { DashboardAccountMenu } from './account-menu-container'
import { MobileProjectMenu } from './mobile-project-menu'
import { PhoneActionsSlotTarget, TopBarSlotTarget } from './top-bar-slot'
import { FramePanel, ResolvingPanel } from './frame-panel'
import { OrgMenu } from './org-menu'
import { OrgSwitcher } from './org-switcher'
import { breadcrumbs, panelModel, railModel, tabBarEntries, type PanelModel } from './nav-model'

/** What the frame shows of the scope the URL names. */
export interface FrameScope {
  slugs: ScopeSlugs
  org: { name: string; initial: string; logo: string | null }
  project?: { name: string; initial: string }
  workspace?: { name: string; initial: string; colour: WorkspaceColour }
}

export interface FrameViewer {
  name: string
  email: string
  image: string | null
}

interface DashboardFrameProps {
  scope: FrameScope
  /** The page being shown; null while landing or on a not-found page (no panel). */
  page: DashboardPage | null
  /** The first place is still being looked up: there is no menu to show yet. */
  resolving?: boolean
  viewer: FrameViewer | null
  /** The current path and query: the rail's Inbox and What's new open over it. */
  here: string
  /** The Inbox is showing, as a popover or a page: it keeps its own count. */
  inboxOpen: boolean
  theme: Theme
  onToggleTheme: () => void
  children: ReactNode
}

/**
 * The dashboard's side menu and top bar around a page: the organization's menu,
 * or, inside a project, the project's.
 */
export function DashboardFrame({
  scope,
  page,
  resolving = false,
  viewer,
  here,
  inboxOpen,
  theme,
  onToggleTheme,
  children,
}: DashboardFrameProps) {
  const extensions = useEnabledExtensions()
  const disabled = useDisabledFeatures()
  const markers = useRailMarkers(scope.slugs.org, inboxOpen).data
  const overlays = {
    here,
    unread: markers?.unread ?? 0,
    whatsNew: markers?.whatsNew ?? false,
  }
  const rail = railModel(scope.slugs.org, page ?? { kind: 'org', page: 'projects' }, overlays, {
    disabled,
    extensions,
  })
  const panel = page
    ? panelModel(page, scope.slugs, extensions, disabled)
    : { mode: 'none' as const }
  const placeCrumbs = page
    ? breadcrumbs(page, scope.slugs, {
        org: scope.org.name,
        project: scope.project?.name,
        workspace: scope.workspace?.name,
      })
    : [{ label: scope.org.name }]
  // Its name isn't known yet: nothing, rather than its slug and then its name.
  const crumbs = resolving ? [] : placeCrumbs
  const notices = appNotices(extensions)
  // Inside a project the organization's menu is hidden: its row opens it.
  const orgRow = resolving ? (
    <Bone className="mx-1.5 h-7 flex-1" />
  ) : (
    <OrgMenu
      org={{ slug: scope.slugs.org, ...scope.org }}
      menuEntries={panel.mode !== 'none' ? rail : undefined}
    />
  )
  const account = viewer && (
    <DashboardAccountMenu
      placement="rail"
      here={here}
      org={scope.slugs.org}
      trigger={<RailAccountButton user={viewer} />}
      user={viewer}
      theme={theme}
      onToggleTheme={onToggleTheme}
    />
  )
  // The same at every level, so the Inbox and the account never move.
  const footer = (
    <div className="flex items-center gap-1">
      <RailIcons entries={rail.secondary} activeKey={page ? rail.activeKey : undefined}>
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </RailIcons>
      {account}
    </div>
  )

  return (
    <AppShell
      menu={
        resolving && scope.slugs.project ? (
          <ResolvingPanel top={orgRow} footer={footer} />
        ) : (
          <FramePanel
            top={orgRow}
            footer={footer}
            panel={panel}
            scope={scope}
            rail={rail}
            activeKey={page ? rail.activeKey : undefined}
          />
        )
      }
      mobileHeader={
        <FrameMobileHeader
          panel={panel}
          scope={scope}
          viewer={viewer}
          here={here}
          theme={theme}
          onToggleTheme={onToggleTheme}
        />
      }
      tabBar={
        <MobileTabBar
          items={tabBarEntries(rail, scope.slugs.org)}
          activeKey={page ? rail.activeKey : undefined}
        />
      }
      floating={
        markers?.assistant &&
        !disabled.includes('assistant') && (
          <AssistantDock
            key={scope.slugs.org}
            slugs={scope.slugs}
            item={page?.kind === 'item' ? page.item : undefined}
          />
        )
      }
    >
      <TopBar breadcrumbs={crumbs}>
        <TopBarSlotTarget />
      </TopBar>
      <PhoneActionsSlotTarget />
      {notices.length > 0 && (
        // A notice with nothing to say renders nothing: `empty:hidden` keeps
        // its padding from showing on every page.
        <div className="page-width flex flex-col gap-2 px-6 pt-4 empty:hidden md:px-8">
          {notices.map(({ id, Notice }) => (
            <Notice key={id} />
          ))}
        </div>
      )}
      {children}
    </AppShell>
  )
}

interface FrameMobileHeaderProps {
  panel: PanelModel
  scope: FrameScope
  viewer: FrameViewer | null
  /** The page you're on: the account menu's overlays open over it. */
  here: string
  theme: Theme
  onToggleTheme: () => void
}

/** Below `md`: on project and workspace pages, back to projects and the project menu; elsewhere the org. */
function FrameMobileHeader({
  panel,
  scope,
  viewer,
  here,
  theme,
  onToggleTheme,
}: FrameMobileHeaderProps) {
  const account = viewer ? (
    <DashboardAccountMenu
      placement="phone"
      here={here}
      org={scope.slugs.org}
      trigger={<RailAccountButton user={viewer} />}
      user={viewer}
      theme={theme}
      onToggleTheme={onToggleTheme}
    />
  ) : null
  if (panel.mode === 'workspace') {
    return (
      <MobileHeader
        back={{ label: 'Back to projects', href: orgPath(scope.slugs.org) }}
        scope={
          <MobileProjectMenu
            slugs={panel.slugs}
            orgName={scope.org.name}
            project={scope.project!}
            workspace={scope.workspace!}
            nav={panel.items}
            activeKey={panel.activeKey}
            projectHref={panel.projectHref}
          />
        }
        account={account}
      />
    )
  }
  if (panel.mode === 'project') {
    // The project's own pages (Workspaces … Settings) live in the same sheet on a phone.
    return (
      <MobileHeader
        back={{ label: 'Back to projects', href: orgPath(scope.slugs.org) }}
        scope={
          <MobileProjectMenu
            slugs={{ org: scope.slugs.org, project: scope.slugs.project! }}
            orgName={scope.org.name}
            project={scope.project!}
            nav={panel.items}
            activeKey={panel.activeKey}
          />
        }
        account={account}
      />
    )
  }
  return (
    <MobileHeader
      org={
        <OrgSwitcher
          trigger={
            <MobileOrgButton
              name={scope.org.name}
              initial={scope.org.initial}
              logo={scope.org.logo}
            />
          }
          current={{ slug: scope.slugs.org, name: scope.org.name }}
        />
      }
      account={account}
    />
  )
}
