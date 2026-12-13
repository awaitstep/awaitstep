import type { OrgRole, SwitcherOrg, SwitcherProject, SwitcherWorkspace } from '@awaitstep/ir'
import { plural } from '../../lib/plural'
import { isNew } from '../../lib/time'

// The second line of each switcher row.

const ROLE_LABEL: Record<OrgRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' }

/** "Owner, 3 projects, 6 members". */
export function orgDetail(org: SwitcherOrg): string {
  return [
    ROLE_LABEL[org.role],
    plural(org.projectCount, 'project'),
    plural(org.memberCount, 'member'),
  ].join(', ')
}

/**
 * "3 workspaces (Sales, IT, Support), opens in Sales" — names and the
 * landing workspace only when there's a choice; "1 workspace" otherwise.
 */
export function projectDetail(project: SwitcherProject, recent: readonly string[]): string {
  const workspaces = project.workspaces
  const count = plural(workspaces.length, 'workspace')
  if (workspaces.length < 2) return count
  const opens =
    recent.map((slug) => workspaces.find((w) => w.slug === slug)).find(Boolean) ?? workspaces[0]!
  return `${count} (${workspaces.map((w) => w.name).join(', ')}), opens in ${opens.name}`
}

/** "4 workflows · 4 members", or "New · nothing built yet" for a young, empty one. */
export function workspaceDetail(workspace: SwitcherWorkspace, now: Date = new Date()): string {
  const empty = workspace.workflows === 0 && workspace.functions === 0
  if (empty) {
    const fresh = isNew(workspace.createdAt, now)
    return fresh ? 'New · nothing built yet' : 'Nothing built yet'
  }
  return `${plural(workspace.workflows, 'workflow')} · ${plural(workspace.members, 'member')}`
}
