import type { ProjectWideRole, ProjectWorkspaceMember } from '@awaitstep/ir'
import type { ProjectRole, WorkspaceChip } from './projects'
import type { OrgRole, Person } from './session'
import type { WorkspaceRole } from './workspaces'

// Dashboard types for one person's access. Web-only until B2 moves them.

/** A project as the access editor lists it, with every workspace in it. */
export interface AccessProject {
  id: string
  name: string
  initial: string
  workspaces: WorkspaceChip[]
}

/**
 * The access editor's working state. Workspace roles under a project that has
 * a role are kept while editing (switching the project role back restores
 * them) but are covered, and never saved.
 */
export interface AccessDraft {
  orgRole: OrgRole
  projects: Record<string, ProjectRole | null>
  workspaces: Record<string, WorkspaceRole | null>
}

/** What saving the access editor sends. */
export interface AccessGrant {
  orgRole: OrgRole
  projects: { projectId: string; role: ProjectRole }[]
  workspaces: { workspaceId: string; role: WorkspaceRole }[]
}

/** A Viewer's ask for edit access to a workspace, sent to one of its admins. */
export interface EditRequest {
  id: string
  workspaceId: string
  from: { id: string; name: string }
  to: { id: string; name: string }
  at: string
}

/** Project settings → Members: someone who opens every workspace. */
export interface ProjectPerson {
  person: Person
  role: ProjectWideRole
}

/** Someone who opens only the workspaces listed. */
export interface WorkspacesPerson {
  person: Person
  workspaces: ProjectWorkspaceMember['workspaces']
}

/** What people added from a project get (21a): one project-wide role, or one role in some workspaces. */
export type ProjectAccessChoice =
  | { scope: 'project'; role: ProjectRole }
  | { scope: 'workspaces'; workspaceIds: string[]; role: WorkspaceRole }

/** Who to add (21a, 21b): people already in the org by id, and new addresses to invite. */
export interface AddPeopleInput {
  userIds: string[]
  emails: string[]
}

/** How each pick went: added, invited, or refused with the backend's reason. */
export interface AddPeopleOutcome {
  /** A user id, or an email for an invite. */
  key: string
  result: 'added' | 'invited' | 'failed'
  /** The refusal's reason when it failed. */
  error?: string
  /** The workspaces actually granted, when the server skipped some of those asked for (21a). */
  workspaces?: string[]
}
