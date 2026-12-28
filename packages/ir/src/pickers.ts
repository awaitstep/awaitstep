import type { OrgRole, ProjectRole, WorkspaceRole } from './access.js'

// What the dashboard's switchers, pickers and create dialogs read: one shape
// each, with only what that control draws.

/** A place offered by name, and picked by id. */
export interface PlaceOption {
  id: string
  name: string
}

export interface SwitcherProject {
  slug: string
  name: string
  /** The workspaces the viewer can open, oldest first. */
  workspaces: { slug: string; name: string }[]
}

export interface SwitcherWorkspace {
  slug: string
  name: string
  colour: string
  createdAt: string
  workflows: number
  functions: number
  members: number
}

export interface SwitcherOrg {
  slug: string
  name: string
  role: OrgRole
  projectCount: number
  memberCount: number
}

/** The phone's project menu. */
export interface MenuWorkspace {
  slug: string
  name: string
  colour: string
  workflows: number
}

/** A project an invitation can name, whole or by workspace. */
export interface InvitePlace extends PlaceOption {
  workspaces: PlaceOption[]
}

/** Where the Assistant can build: a project, and its workspaces the viewer edits. */
export interface BuildPlace {
  slug: string
  name: string
  workspaces: { slug: string; name: string }[]
}

/** `GET /org-page/build-places`. */
export interface BuildPlaces {
  places: BuildPlace[]
  /** The viewer can open a project, whether or not they may build in one. */
  hasProjects: boolean
}

/** Someone offered by a picker; `email` only for org owners and admins, and on your own row. */
export interface PersonOption {
  id: string
  name: string
  email?: string
  image: string | null
}

/** An org owner or admin to ask. */
export interface OrgAdminOption extends PersonOption {
  role: OrgRole
}

/** An org the project can move to. */
export interface MoveOrgOption {
  id: string
  slug: string
  name: string
}

/** Someone Add people can offer for a workspace, and how they stand to it. */
export interface WorkspaceCandidate extends PersonOption {
  /** They open it already. */
  here: { role: WorkspaceRole; inherited: boolean } | null
  /** They work in the project. */
  inProject: boolean
  /** Its workspaces they hold a role in, of those the viewer opens. */
  workspaces: string[]
}

/** Someone Add people can offer for a project, and how they stand to it. */
export interface ProjectCandidate extends PersonOption {
  /** A role over the whole project. */
  wide: { orgRole: OrgRole; projectRole: ProjectRole | null } | null
  workspaces: string[]
}

/** A workspace on its project's Workspaces page. */
export interface WorkspaceCardData {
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
  people: Faces
}

/** The people an avatar stack shows, and how many there are. */
/** A project's card on the org home. */
export interface HomeProject {
  id: string
  slug: string
  name: string
  description: string | null
  workspaces: { id: string; name: string; colour: string }[]
  workflows: number
  failing: number
  lastRunAt: string | null
  people: Faces
  /** The one the viewer was last in. */
  current: boolean
}

export interface Faces {
  count: number
  first: { id: string; name: string; image: string | null }[]
}
