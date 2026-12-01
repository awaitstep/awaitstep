import type { LockState } from './locks'
import type { ProjectRole } from './projects'
import type { OrgRole } from './session'
import type { Workspace, WorkspaceRole } from './workspaces'

// The capability vocabulary is @awaitstep/ir's, shared with the API and the dummy server.
export type {
  Allowed,
  Capabilities,
  OrgCapability,
  ProjectCapability,
  WorkspaceCapability,
} from '@awaitstep/ir'
import type {
  Capabilities,
  OrgCapability,
  ProjectCapability,
  WorkspaceCapability,
} from '@awaitstep/ir'

// What a URL's slugs resolve to: names, marks and what the viewer may do
// there. Everything else a page shows comes from that page's own request.

export interface ScopeOrg {
  id: string
  slug: string
  name: string
  initial: string
  logo: string | null
}

export interface ScopeProject {
  id: string
  slug: string
  name: string
  initial: string
  lock: LockState
}

export type ScopeWorkspace = Pick<
  Workspace,
  'id' | 'projectId' | 'slug' | 'name' | 'initial' | 'colour' | 'lock'
>

export interface OrgScope {
  org: ScopeOrg
  viewerRole: OrgRole
  viewerCan: Capabilities<OrgCapability>
}

export interface ProjectScope {
  project: ScopeProject
  /** Effective role: org owners and admins count as project admins. */
  viewerRole: ProjectRole | null
  viewerCan: Capabilities<ProjectCapability>
}

export interface WorkspaceScope {
  workspace: ScopeWorkspace
  /** Effective role, after the org and project roles that cover it. */
  viewerRole: WorkspaceRole
  viewerCan: Capabilities<WorkspaceCapability>
}

/**
 * What a URL's slugs name. Missing and hidden scopes give the same result,
 * so a page can't tell a workspace exists when the viewer can't open it.
 */
export interface NotFound {
  kind: 'organization' | 'project' | 'workspace'
  slug: string
  parent: { name: string; slug: string } | null
}

export type ScopeLookup =
  | { found: true; org: OrgScope; project?: ProjectScope; workspace?: WorkspaceScope }
  | { found: false; notFound: NotFound }

/** The slugs a dashboard URL carries: `/acme/project-101/sales`. */
export interface ScopeSlugs {
  org: string
  project?: string
  workspace?: string
}

/**
 * A level something is set at, by slug: the org, a project in it, or a
 * workspace in that. Keys and variables are both scoped this way.
 */
export interface LevelSlugs {
  level: 'organization' | 'project' | 'workspace'
  project?: string
  workspace?: string
}
