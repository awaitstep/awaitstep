import { createContext, useContext } from 'react'
import type {
  OrgScope,
  ProjectScope,
  ScopeLookup,
  ScopeSlugs,
  WorkspaceScope,
} from '../../types/dashboard/scope'

/** What the URL's slugs resolved to: each level's ids, names and what the viewer may do there. */
export type Place = Extract<ScopeLookup, { found: true }>

/**
 * The place the dashboard shell resolved for this URL, once, before the page
 * rendered: null until its answer arrives. Everything below the shell reads
 * ids and permissions from here and never looks a scope up again.
 */
export const PlaceContext = createContext<Place | null>(null)

export function usePlace(): Place | null {
  return useContext(PlaceContext)
}

/** The org the page is in, if `org` is the one the URL names. */
export function useOrgPlace(org: string): OrgScope | null {
  const place = usePlace()
  return place && place.org.org.slug === org ? place.org : null
}

/** The org and project the page is in, if the slugs are the ones the URL names. */
export function useProjectPlace(
  slugs: Required<Pick<ScopeSlugs, 'org' | 'project'>>,
): { org: OrgScope; project: ProjectScope } | null {
  const place = usePlace()
  if (!place?.project) return null
  if (place.org.org.slug !== slugs.org || place.project.project.slug !== slugs.project) return null
  return { org: place.org, project: place.project }
}

/** The org, project and workspace the page is in, if the slugs are the ones the URL names. */
export function useWorkspacePlace(
  slugs: Required<ScopeSlugs>,
): { org: OrgScope; project: ProjectScope; workspace: WorkspaceScope } | null {
  const place = usePlace()
  const project = useProjectPlace(slugs)
  if (!project || !place?.workspace || place.workspace.workspace.slug !== slugs.workspace)
    return null
  return { ...project, workspace: place.workspace }
}
