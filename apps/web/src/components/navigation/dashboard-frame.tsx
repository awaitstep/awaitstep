import type { ReactNode } from 'react'
import { Layers } from 'lucide-react'
import type { Theme } from '../../lib/theme'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import type { WorkspaceColour } from '../ui/workspace-colour'
import { useRailMarkers } from '../../data/dashboard/inbox'
import { orgPath } from '../../lib/dashboard-paths'
import { AppShell } from '../shell/app-shell'
import { ContextPanel, PanelScopeButton } from '../shell/context-panel'
import { MobileHeader, MobileOrgButton, MobileTabBar } from '../shell/mobile-nav'
import { OrgRail } from '../shell/org-rail'
import { PanelItem, PanelSection } from '../shell/panel-item'
import { RailAccountButton, RailOrgButton } from '../shell/rail-item'
import { TopBar } from '../shell/top-bar'
import { useEnabledExtensions } from '../../extensions/registry'
import { appNotices } from '../../extensions/account-pages'
import { useDisabledFeatures } from '../../lib/feature-switches'
import type { DashboardPage } from './dashboard-page'
import { DashboardAccountMenu } from './account-menu-container'
import { MobileProjectMenu } from './mobile-project-menu'
import { PhoneActionsSlotTarget, TopBarSlotTarget } from './top-bar-slot'
import { OrgSwitcher } from './org-switcher'
import { ProjectSwitcher } from './project-switcher'
import { WorkspaceSwitcher } from './workspace-switcher'
import {
  breadcrumbs,
  panelModel,
  railModel,
  tabBarEntries,
  type NavItem,
  type PanelModel,
} from './nav-model'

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
 * The dashboard's rail, context panel and top bar around a page. The scope
 * buttons and account avatar open nothing yet: the switchers and account menu
 * are N2.
 */
export function DashboardFrame({
  scope,
  page,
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
  const crumbs = page
    ? breadcrumbs(page, scope.slugs, {
        org: scope.org.name,
        project: scope.project?.name,
        workspace: scope.workspace?.name,
      })
    : [{ label: scope.org.name }]
  const notices = appNotices(extensions)

  return (
    <AppShell
      rail={
        <OrgRail
          org={
            <OrgSwitcher
              trigger={
                <RailOrgButton
                  name={scope.org.name}
                  initial={scope.org.initial}
                  logo={scope.org.logo}
                />
              }
              current={{ slug: scope.slugs.org, name: scope.org.name }}
            />
          }
          primary={rail.primary}
          secondary={rail.secondary}
          activeKey={page ? rail.activeKey : undefined}
          theme={theme}
          onToggleTheme={onToggleTheme}
          account={
            viewer ? (
              <DashboardAccountMenu
                placement="rail"
                here={here}
                org={scope.slugs.org}
                trigger={<RailAccountButton user={viewer} />}
                user={viewer}
                theme={theme}
                onToggleTheme={onToggleTheme}
              />
            ) : null
          }
        />
      }
      panel={<FramePanel panel={panel} scope={scope} />}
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

function NavSection({
  title,
  items,
  activeKey,
}: {
  title?: string
  items: NavItem[]
  activeKey: string
}) {
  return (
    <PanelSection title={title}>
      {items.map(({ key, ...item }) => (
        <PanelItem key={key} {...item} active={key === activeKey} />
      ))}
    </PanelSection>
  )
}

/** The panel's project header: opens the project switcher. */
function ProjectHeader({ scope }: { scope: FrameScope }) {
  const project = scope.project!
  return (
    <ProjectSwitcher
      org={{ slug: scope.slugs.org, name: scope.org.name }}
      currentProject={scope.slugs.project}
      // The kit button itself: a popover trigger must receive its props and ref.
      trigger={
        <PanelScopeButton
          variant="header"
          scope="Project"
          name={project.name}
          tile={{ initial: project.initial }}
        />
      }
    />
  )
}

function FramePanel({ panel, scope }: { panel: PanelModel; scope: FrameScope }) {
  switch (panel.mode) {
    case 'none':
      return null
    case 'workspace':
      return (
        <ContextPanel
          label="Project"
          header={<ProjectHeader scope={scope} />}
          footer={<PanelItem href={panel.projectHref} icon={Layers} label="Manage project" />}
        >
          <WorkspaceSwitcher
            slugs={panel.slugs}
            projectName={scope.project!.name}
            page={panel.page}
            trigger={
              <PanelScopeButton
                variant="card"
                scope="Workspace"
                name={scope.workspace!.name}
                tile={{ initial: scope.workspace!.initial, colour: scope.workspace!.colour }}
              />
            }
          />
          <NavSection items={panel.items} activeKey={panel.activeKey} />
        </ContextPanel>
      )
    case 'project':
      return (
        <ContextPanel label="Project" header={<ProjectHeader scope={scope} />}>
          <div className="pt-3">
            <NavSection items={panel.items} activeKey={panel.activeKey} />
          </div>
        </ContextPanel>
      )
  }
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
      trigger={<RailAccountButton user={viewer} className="mt-0" />}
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
          side="bottom"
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
