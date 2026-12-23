import {
  Activity,
  Bell,
  BookOpen,
  Box,
  Braces,
  CirclePlay,
  Code,
  House,
  KeyRound,
  Layers,
  LayoutGrid,
  Library,
  Settings,
  Share2,
  Sparkles,
  SquareTerminal,
  Users,
  Workflow,
} from 'lucide-react'
import { ContextPanel, PanelScopeButton } from '../../context-panel'
import { PanelItem, PanelSection } from '../../panel-item'
import { RailIcons, RailLinks } from '../../rail-icons'
import { RailAccountButton, type RailEntry } from '../../rail-item'

// Canvas sample data (Acme Inc · Project 101 · Sales) shared by the shell's
// stories and tests. Hrefs follow the W1 route tree.

const ORG = '/acme'
const PROJECT = `${ORG}/project-101`
const WORKSPACE = `${PROJECT}/sales`

export const railPrimary: RailEntry[] = [
  { key: 'projects', href: `${ORG}/projects`, icon: House, label: 'Projects' },
  { key: 'resources', href: `${ORG}/resources`, icon: Box, label: 'Resources' },
  { key: 'audit', href: `${ORG}/audit`, icon: Activity, label: 'Audit log' },
  { key: 'settings', href: `${ORG}/settings/general`, icon: Settings, label: 'Settings' },
]

export const railSecondary: RailEntry[] = [
  {
    key: 'whats-new',
    href: `${ORG}/whats-new`,
    icon: Sparkles,
    label: "What's new",
    badge: { kind: 'dot', description: '2 updates since your last visit' },
  },
  {
    key: 'inbox',
    href: `${ORG}/inbox`,
    icon: Bell,
    label: 'Inbox',
    badge: { kind: 'count', value: 3, description: '3 unread notifications' },
  },
  { key: 'playground', href: '/api-playground', icon: SquareTerminal, label: 'Playground' },
  {
    key: 'docs',
    href: 'https://docs.awaitstep.dev',
    icon: BookOpen,
    label: 'Docs',
    external: true,
  },
]

function SampleBottom({ activeKey }: { activeKey?: string }) {
  return (
    <div className="flex items-center gap-1">
      <RailIcons entries={railSecondary} activeKey={activeKey} />
      <RailAccountButton user={{ name: 'Ama Mensah', email: 'ama@acme.test' }} />
    </div>
  )
}

/** The organization's menu. */
export function OrgPanel({ active }: { active?: string }) {
  return (
    <ContextPanel label="Organization" footer={<SampleBottom activeKey={active} />}>
      <div className="pt-3">
        <PanelSection>
          {railPrimary.map(({ key, badge: _badge, ...item }) => (
            <PanelItem key={key} {...item} active={key === active} />
          ))}
        </PanelSection>
      </div>
      <div className="mt-auto pt-3">
        <RailLinks entries={railSecondary} activeKey={active} />
      </div>
    </ContextPanel>
  )
}

function ProjectHeader() {
  return (
    <PanelScopeButton variant="header" scope="Project" name="Project 101" tile={{ initial: 'P' }} />
  )
}

export const workspaceItems = [
  { key: 'overview', href: `${WORKSPACE}/overview`, icon: LayoutGrid, label: 'Overview' },
  { key: 'workflows', href: `${WORKSPACE}/workflows`, icon: Workflow, label: 'Workflows' },
  { key: 'functions', href: `${WORKSPACE}/functions`, icon: Code, label: 'Functions' },
  {
    key: 'scripts-nodes',
    href: `${WORKSPACE}/scripts-nodes`,
    icon: Library,
    label: 'Scripts & nodes',
  },
  { key: 'runs', href: `${WORKSPACE}/runs`, icon: CirclePlay, label: 'Runs' },
  { key: 'wsettings', href: `${WORKSPACE}/settings`, icon: Settings, label: 'Workspace settings' },
]

export function WorkspacePanel({ active }: { active?: string }) {
  return (
    <ContextPanel label="Project" header={<ProjectHeader />} footer={<SampleBottom />}>
      <PanelScopeButton
        variant="card"
        scope="Workspace"
        name="Sales"
        tile={{ initial: 'S', colour: 'green' }}
      />
      <PanelSection>
        {workspaceItems.map(({ key, ...item }) => (
          <PanelItem key={key} {...item} active={key === active} />
        ))}
      </PanelSection>
      <div className="mt-auto pt-3">
        <PanelSection>
          <PanelItem href={`${PROJECT}/workspaces`} icon={Layers} label="Manage project" />
        </PanelSection>
      </div>
    </ContextPanel>
  )
}

const projectItems = [
  { key: 'workspaces', href: `${PROJECT}/workspaces`, icon: Layers, label: 'Workspaces' },
  { key: 'shared', href: `${PROJECT}/shared`, icon: Share2, label: 'Workflows & functions' },
  { key: 'members', href: `${PROJECT}/members`, icon: Users, label: 'Members' },
  { key: 'keys', href: `${PROJECT}/api-keys`, icon: KeyRound, label: 'Access keys' },
  { key: 'variables', href: `${PROJECT}/variables`, icon: Braces, label: 'Variables' },
  { key: 'settings', href: `${PROJECT}/settings`, icon: Settings, label: 'Settings' },
]

/** The project's menu: its pages in one list, no heading and no way back to a workspace. */
export function ProjectSettingsPanel({ active }: { active?: string }) {
  return (
    <ContextPanel label="Project" header={<ProjectHeader />} footer={<SampleBottom />}>
      <div className="pt-3">
        <PanelSection>
          {projectItems.map(({ key, ...item }) => (
            <PanelItem key={key} {...item} active={key === active} />
          ))}
        </PanelSection>
      </div>
    </ContextPanel>
  )
}
