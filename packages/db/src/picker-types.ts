import type { ProjectGrant, WorkspaceGrant } from './types.js'

// The dashboard's switchers, pickers and create dialogs, one shape per
// control: what each statement in `adapters/pickers.ts` answers.

export interface PlaceOptionRow {
  id: string
  name: string
}

export interface SwitcherProjectRow {
  slug: string
  name: string
  workspaces: { slug: string; name: string }[]
}

export interface SwitcherWorkspaceRow {
  slug: string
  name: string
  colour: string
  createdAt: string
  workflows: number
  functions: number
  members: number
}

export interface SwitcherOrgRow {
  slug: string
  name: string
  role: string
  projectCount: number
  memberCount: number
}

export interface MenuWorkspaceRow {
  slug: string
  name: string
  colour: string
  workflows: number
}

export interface InvitePlaceRow extends PlaceOptionRow {
  workspaces: PlaceOptionRow[]
}

/** A project the viewer can build in, and its workspaces they can. */
export interface BuildPlaceRow {
  slug: string
  name: string
  workspaces: { slug: string; name: string }[]
}

export interface BuildPlacesRead {
  places: BuildPlaceRow[]
  /** They can open a project, whether or not they may build in one. */
  hasProjects: boolean
}

/** A project on the agent consent page, with the rows that make the viewer's roles there. */
export interface ConsentPlaceRow extends PlaceOptionRow {
  slug: string
  projectGrant: ProjectGrant | null
  workspaces: (PlaceOptionRow & { slug: string; workspaceGrant: WorkspaceGrant | null })[]
}

export interface PersonOptionRow {
  id: string
  name: string
  email: string
  image: string | null
}

export interface OrgAdminRow extends PersonOptionRow {
  role: string
}

export interface WorkspaceCandidateRow extends PersonOptionRow {
  orgRole: string
  projectGrant: ProjectGrant | null
  workspaceGrant: WorkspaceGrant | null
  /** The project's workspaces they hold a grant in, of those the viewer opens. */
  workspaces: string[]
}

export interface ProjectCandidateRow extends PersonOptionRow {
  orgRole: string
  projectGrant: ProjectGrant | null
  workspaces: string[]
}

export interface MoveOrgRow {
  id: string
  slug: string
  name: string
}

export interface FacesRow {
  count: number
  first: { id: string; name: string; image: string | null }[]
}

export interface WorkspaceCardRow {
  id: string
  slug: string
  name: string
  colour: string
  description: string | null
  createdAt: string
  createdByName: string | null
  counts: {
    workflows: number
    functions: number
    sharedOut: number
    failing: number
    lastRunAt: string | null
  }
  people: FacesRow
}

/** The reads behind those controls; `DatabaseAdapter` has each. */
export interface PickerReads {
  /** The caller's organizations, by name. */
  listSwitcherOrgs(userId: string): Promise<SwitcherOrgRow[]>
  /** The projects the viewer can open, newest first. */
  listProjectOptions(organizationId: string, viewerId: string): Promise<PlaceOptionRow[]>
  listSwitcherProjects(organizationId: string, viewerId: string): Promise<SwitcherProjectRow[]>
  listInvitePlaces(organizationId: string, viewerId: string): Promise<InvitePlaceRow[]>
  /** Where the viewer may build: the workspaces they edit, by project, newest project first. */
  listBuildPlaces(organizationId: string, viewerId: string): Promise<BuildPlacesRead>
  /**
   * The agent consent page's places: the organization's projects the viewer
   * opens, each with the workspaces they open, and their grant rows at each.
   */
  listConsentPlaces(organizationId: string, viewerId: string): Promise<ConsentPlaceRow[]>
  /** The first of `recent` (slugs, latest first) the viewer can open, else their newest project. */
  getLandingProject(
    organizationId: string,
    viewerId: string,
    recent: string[],
  ): Promise<string | null>
  /** Slugs of the organization's projects that begin with `prefix`, seen or not. */
  listProjectSlugs(organizationId: string, viewerId: string, prefix: string): Promise<string[]>
  /** The organization's people the viewer may be told about, by name. */
  listPeopleOptions(
    organizationId: string,
    viewerId: string,
    options: { seeAll: boolean; notInWholeProject?: string },
  ): Promise<PersonOptionRow[]>
  listOrgAdmins(organizationId: string, viewerId: string): Promise<OrgAdminRow[]>
  listWorkspaceOptions(projectId: string, viewerId: string): Promise<PlaceOptionRow[]>
  listSwitcherWorkspaces(projectId: string, viewerId: string): Promise<SwitcherWorkspaceRow[]>
  listMenuWorkspaces(projectId: string, viewerId: string): Promise<MenuWorkspaceRow[]>
  listWorkspaceCards(projectId: string, viewerId: string): Promise<WorkspaceCardRow[]>
  listWorkspaceSlugs(projectId: string, prefix: string): Promise<string[]>
  listProjectCandidates(
    projectId: string,
    viewerId: string,
    options: { seeAll: boolean },
  ): Promise<ProjectCandidateRow[]>
  listWorkspaceCandidates(
    workspaceId: string,
    viewerId: string,
    options: { seeAll: boolean },
  ): Promise<WorkspaceCandidateRow[]>
  /** Organizations the viewer owns or administers, besides the project's own. */
  listMoveOrgs(projectId: string, viewerId: string): Promise<MoveOrgRow[]>
}
