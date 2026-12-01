import type {
  OrgAdminOption,
  OrgRole,
  PersonOption,
  ProjectCandidate,
  SwitcherOrg,
  WorkspaceCandidate,
} from '@awaitstep/ir'
import { isOrgAdmin } from '@awaitstep/ir'
import type {
  OrgAdminRow,
  PersonOptionRow,
  ProjectCandidateRow,
  SwitcherOrgRow,
  WorkspaceCandidateRow,
} from '@awaitstep/db'
import { parseOrgRole } from './org-role.js'
import { emailFor, rolesOf, type RecordAudience } from './scope-records.js'

// The picker rows whose roles the API resolves, or whose emails the viewer's
// role decides; the other pickers answer their rows as read.

export function switcherOrg(row: SwitcherOrgRow): SwitcherOrg {
  return { ...row, role: parseOrgRole(row.role) }
}

export function personOption(row: PersonOptionRow, audience: RecordAudience): PersonOption {
  const email = emailFor(row, audience)
  return {
    id: row.id,
    name: row.name,
    ...(email !== undefined ? { email } : {}),
    image: row.image,
  }
}

export function orgAdminOption(row: OrgAdminRow, audience: RecordAudience): OrgAdminOption {
  return { ...personOption(row, audience), role: parseOrgRole(row.role) }
}

function wideRole(row: {
  orgRole: string
  projectGrant: 'admin' | 'member' | null
}): ProjectCandidate['wide'] {
  const orgRole: OrgRole = parseOrgRole(row.orgRole)
  return isOrgAdmin(orgRole) || row.projectGrant !== null
    ? { orgRole, projectRole: row.projectGrant }
    : null
}

export function projectCandidate(
  row: ProjectCandidateRow,
  audience: RecordAudience,
): ProjectCandidate {
  return { ...personOption(row, audience), wide: wideRole(row), workspaces: row.workspaces }
}

export function workspaceCandidate(
  row: WorkspaceCandidateRow,
  audience: RecordAudience,
): WorkspaceCandidate {
  const roles = rolesOf(row)
  const role = roles.workspaceRole
  return {
    ...personOption(row, audience),
    here: role ? { role, inherited: role === roles.inheritedWorkspaceRole } : null,
    inProject: wideRole(row) !== null || row.workspaces.length > 0,
    workspaces: row.workspaces,
  }
}
