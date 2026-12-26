import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ApiKey } from '../../../types/dashboard/api-keys'
import { KeyLevelCards } from './key-level-cards'
import { KeyTable } from './key-table'

// KeysPage: the level cards and a level's key list.
const meta = {
  title: 'Keys/Key list',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const NOW = new Date('2026-10-27T12:00:00.000Z')
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
const inDays = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString()

const KEYS: ApiKey[] = [
  {
    id: 'k1',
    level: 'project',
    name: 'CI deploys',
    source: 'key',
    prefix: 'ask_Kq3VtR8m…a71d',
    permissions: { workflows: ['read', 'deploy'], runs: ['read'] },
    createdByName: 'Tom Becker',
    mine: false,
    lastUsedAt: ago(22),
    expiresAt: null,
    reaches: { count: 1, first: ['Project 101'] },
  },
  {
    id: 'k2',
    level: 'project',
    name: 'Agent (Claude)',
    source: 'oauth',
    prefix: 'ask_zN8wLc2e…2e07',
    permissions: { workflows: ['read', 'write'], variables: ['read'], runs: ['read'] },
    createdByName: 'Ama Mensah',
    mine: true,
    lastUsedAt: ago(180),
    expiresAt: inDays(28),
    reaches: { count: 2, first: ['Marketing Site', 'Project 101'] },
  },
  {
    id: 'k3',
    level: 'project',
    name: 'Read-only dashboard',
    source: 'key',
    prefix: 'ask_H2pmXd7q…90fa',
    permissions: { workspaces: ['read'], workflows: ['read'], runs: ['read'] },
    createdByName: 'Lena Ortiz',
    mine: false,
    lastUsedAt: null,
    expiresAt: inDays(3),
    reaches: { count: 1, first: ['Project 101'] },
  },
  {
    id: 'k4',
    level: 'project',
    name: 'Nightly sync',
    source: 'key',
    prefix: 'ask_P7sbQe1w…c33b',
    permissions: { workflows: ['read', 'run'], variables: ['read'] },
    createdByName: 'Tom Becker',
    mine: false,
    lastUsedAt: ago(60 * 24 * 3),
    expiresAt: inDays(-2),
    reaches: { count: 1, first: ['Project 101'] },
  },
]

const LINKS = {
  organization: { href: '#org-keys', label: 'Organization keys' },
  workspace: { href: '#workspace-settings', label: 'In Workspace settings' },
}

function noop() {}

export const ProjectLevel: Story = {
  render: () => (
    <div className="flex max-w-[1200px] flex-col gap-6">
      <KeyLevelCards current="project" links={LINKS} />
      <KeyTable caption="Project keys" keys={KEYS} onChange={noop} onRevoke={noop} now={NOW} />
    </div>
  ),
}

/** Keys shared with a place are only taken off it there. */
export const Shared: Story = {
  render: () => (
    <KeyTable
      caption="Keys reaching this project"
      keys={KEYS}
      onRevoke={noop}
      revokeLabel="Revoke access"
      now={NOW}
    />
  ),
}

export const ReadOnly: Story = {
  render: () => <KeyTable caption="Project keys" keys={KEYS} now={NOW} />,
}

export const Empty: Story = {
  render: () => <KeyTable caption="Project keys" keys={[]} empty="No project keys yet." />,
}

export const Inherited: Story = {
  render: () => <KeyTable caption="Inherited from the project" keys={KEYS} inherited now={NOW} />,
}
