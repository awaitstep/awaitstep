import type { FacesRow } from './picker-types.js'
import type { PaginatedResult } from './pagination.js'

/** A project's card on the org home. */
export interface HomeProjectRow {
  id: string
  slug: string
  name: string
  description: string | null
  workspaces: { id: string; name: string; colour: string }[]
  workflows: number
  failing: number
  lastRunAt: string | null
  people: FacesRow
  /** The one the viewer was last in; first of the first page. */
  current: boolean
}

export interface HomeProjectsQuery {
  /** Matches a project's name, or one of its workspaces'. */
  search?: string
  /** Slugs the browser remembers, latest first. */
  recent: string[]
  cursor?: string
}

/** The org home's reads; `DatabaseAdapter` has each. */
export interface OrgHomeReads {
  /** The projects the viewer can open, a page at a time: the current one, then newest first. */
  listHomeProjects(
    organizationId: string,
    viewerId: string,
    query: HomeProjectsQuery,
  ): Promise<PaginatedResult<HomeProjectRow>>
}
