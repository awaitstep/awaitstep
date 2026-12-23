import type { ReactNode } from 'react'
import { Layers } from 'lucide-react'
import { ContextPanel, PanelScopeButton } from '../shell/context-panel'
import { PanelItem, PanelSection } from '../shell/panel-item'
import { RailLinks } from '../shell/rail-icons'
import { Bone } from '../ui/skeletons'
import type { FrameScope } from './dashboard-frame'
import type { NavItem, PanelModel, RailModel } from './nav-model'
import { ProjectSwitcher } from './project-switcher'
import { WorkspaceSwitcher } from './workspace-switcher'

function NavSection({ items, activeKey }: { items: NavItem[]; activeKey: string }) {
  return (
    <PanelSection>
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

/** Holds the project panel's place while its names and pages are looked up. */
export function ResolvingPanel({ top, footer }: { top: ReactNode; footer: ReactNode }) {
  return (
    <ContextPanel
      label="Project"
      top={top}
      header={<Bone className="mx-3.5 h-8 flex-1" />}
      footer={footer}
    >
      <div aria-hidden="true" className="flex flex-col gap-4 px-2.5 pt-3">
        <Bone className="h-12 w-full" />
        <Bone className="h-5 w-32" />
        <Bone className="h-5 w-28" />
        <Bone className="h-5 w-36" />
      </div>
    </ContextPanel>
  )
}

interface FramePanelProps {
  /** The organization's row. */
  top: ReactNode
  /** The bottom row, the same at every level. */
  footer: ReactNode
  panel: PanelModel
  scope: FrameScope
  rail: RailModel
  /** The organization page being shown, if it is one. */
  activeKey: string | undefined
}

/** The side menu: the organization's pages, or the project's or workspace's you are in. */
export function FramePanel({ top, footer, panel, scope, rail, activeKey }: FramePanelProps) {
  switch (panel.mode) {
    case 'none':
      return (
        <ContextPanel label="Organization" top={top} footer={footer}>
          <div className="pt-3">
            <PanelSection>
              {rail.primary.map(({ key, badge: _badge, ...item }) => (
                <PanelItem key={key} {...item} active={key === activeKey} />
              ))}
            </PanelSection>
          </div>
          <div className="mt-auto pt-3">
            <RailLinks entries={rail.secondary} activeKey={activeKey} />
          </div>
        </ContextPanel>
      )
    case 'workspace':
      return (
        <ContextPanel
          label="Project"
          top={top}
          header={<ProjectHeader scope={scope} />}
          footer={footer}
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
          <div className="mt-auto pt-3">
            <PanelSection>
              <PanelItem href={panel.projectHref} icon={Layers} label="Manage project" />
            </PanelSection>
          </div>
        </ContextPanel>
      )
    case 'project':
      return (
        <ContextPanel
          label="Project"
          top={top}
          header={<ProjectHeader scope={scope} />}
          footer={footer}
        >
          <div className="pt-3">
            <NavSection items={panel.items} activeKey={panel.activeKey} />
          </div>
        </ContextPanel>
      )
  }
}
