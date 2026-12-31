import {
  agentGrantCeiling,
  capToCeiling,
  matchCappedPreset,
  matchPreset,
  parseKeyPermissions,
  type KeyPreset,
  resolveRoles,
  type KeyLevel,
  type KeyPermissions,
  type OrgRole,
} from '@awaitstep/ir'
import type { ConsentPlaceRow, LiveOAuthGrant } from '@awaitstep/db'

/** One row of the consent page's place picker: where an agent app may work, and how far. */
export interface ConsentPlace {
  /** Stable within the page: `org`, `p:<projectId>` or `w:<workspaceId>`. */
  key: string
  level: KeyLevel
  name: string
  projectId: string | null
  projectName: string | null
  workspaceId: string | null
  /** The dashboard path below the organization, e.g. `sales/eu`; empty for the organization. */
  path: string
  /** Why the person can't give access here; null when they can. */
  refusal: string | null
  /** The most they may give here: empty when refused. */
  ceiling: KeyPermissions
  /** What the person is here, for the line that says which place caps the access; null when nothing. */
  role: ConsentRole | null
}

export type ConsentRole = 'admin' | 'editor' | 'viewer'

function consentRole(role: string | null | undefined): ConsentRole | null {
  if (role === 'owner' || role === 'admin') return 'admin'
  if (role === 'member' || role === 'editor') return 'editor'
  return role === 'viewer' ? 'viewer' : null
}

function placeAt(
  level: KeyLevel,
  base: Omit<ConsentPlace, 'level' | 'refusal' | 'ceiling' | 'role'>,
  reach: ReturnType<typeof agentGrantCeiling>,
  role: string | null | undefined,
): ConsentPlace {
  return reach.allowed
    ? { ...base, level, refusal: null, ceiling: reach.ceiling, role: consentRole(role) }
    : { ...base, level, refusal: reach.reason, ceiling: {}, role: consentRole(role) }
}

/**
 * The places a person sees on the consent page, in the picker's order: each
 * project they open followed by its workspaces, then the whole organization.
 * Each carries the ceiling their role sets there (`agentGrantCeiling`).
 */
export function consentPlaces(
  orgRole: OrgRole | null,
  projects: ConsentPlaceRow[],
): ConsentPlace[] {
  const places: ConsentPlace[] = []
  for (const project of projects) {
    const projectRoles = resolveRoles({
      orgRole,
      projectGrant: project.projectGrant,
      workspaceGrant: null,
    })
    places.push(
      placeAt(
        'project',
        {
          key: `p:${project.id}`,
          name: project.name,
          projectId: project.id,
          projectName: project.name,
          workspaceId: null,
          path: project.slug,
        },
        agentGrantCeiling('project', { ...projectRoles, workspaceRole: null }),
        projectRoles.projectRole,
      ),
    )
    for (const workspace of project.workspaces) {
      const roles = resolveRoles({
        orgRole,
        projectGrant: project.projectGrant,
        workspaceGrant: workspace.workspaceGrant,
      })
      places.push(
        placeAt(
          'workspace',
          {
            key: `w:${workspace.id}`,
            name: workspace.name,
            projectId: project.id,
            projectName: project.name,
            workspaceId: workspace.id,
            path: `${project.slug}/${workspace.slug}`,
          },
          agentGrantCeiling('workspace', roles),
          roles.workspaceRole,
        ),
      )
    }
  }
  places.push(
    placeAt(
      'organization',
      {
        key: 'org',
        name: 'Whole organization',
        projectId: null,
        projectName: null,
        workspaceId: null,
        path: '',
      },
      agentGrantCeiling('organization', { orgRole, projectRole: null, workspaceRole: null }),
      orgRole,
    ),
  )
  return places
}

/** Where a grant sits among the places, by the key the picker uses. */
function placeKeyOf(grant: Pick<LiveOAuthGrant, 'level' | 'placeId'>): string {
  if (grant.level === 'organization') return 'org'
  return `${grant.level === 'project' ? 'p' : 'w'}:${grant.placeId}`
}

/** The places a grant reaches, by the picker's keys and by name; none for the whole organization. */
export function grantPlaces(
  grant: Pick<LiveOAuthGrant, 'level' | 'placeId' | 'placeName' | 'projects'>,
): { key: string; name: string }[] {
  if (grant.level === 'project') {
    return grant.projects.map((project) => ({ key: `p:${project.id}`, name: project.name }))
  }
  return grant.level === 'workspace' && grant.placeId
    ? [{ key: `w:${grant.placeId}`, name: grant.placeName ?? '' }]
    : []
}

/**
 * The most a person may give across several projects at once: what every one
 * of their ceilings allows. Refused when a project is not among their places
 * (another organization's, one they can't open) or their role gives nothing there.
 */
export function projectsCeiling(
  places: readonly ConsentPlace[],
  projectIds: readonly string[],
): ReturnType<typeof agentGrantCeiling> {
  let ceiling: KeyPermissions | null = null
  for (const id of projectIds) {
    const place = places.find((candidate) => candidate.key === `p:${id}`)
    if (!place) return { allowed: false, reason: NOT_YOUR_PROJECT }
    if (place.refusal) return { allowed: false, reason: place.refusal }
    ceiling = ceiling ? capToCeiling(place.ceiling, ceiling) : place.ceiling
  }
  return ceiling ? { allowed: true, ceiling } : { allowed: false, reason: NOT_YOUR_PROJECT }
}

export const NOT_YOUR_PROJECT =
  'One of those projects isn’t in this organization, or you can’t open it.'

/**
 * What an app already has, as the consent page names it: the preset it
 * matches once capped at the person's role there (a viewer's Read only is
 * read cells only), or Custom. A grant on several projects is capped at what
 * the person may give in all of them.
 */
export function existingAccess(
  places: readonly ConsentPlace[],
  grant: Pick<LiveOAuthGrant, 'level' | 'placeId' | 'permissions' | 'projects'>,
): KeyPreset | 'custom' {
  const permissions = parseKeyPermissions(grant.permissions) ?? {}
  if (grant.level === 'project' && grant.projects.length > 1) {
    const reach = projectsCeiling(
      places,
      grant.projects.map((project) => project.id),
    )
    return reach.allowed
      ? matchCappedPreset('project', reach.ceiling, permissions)
      : matchPreset('project', permissions)
  }
  const place = places.find((candidate) => candidate.key === placeKeyOf(grant))
  // A place they can no longer give access to has no ceiling: name the cells as they are.
  return place && !place.refusal
    ? matchCappedPreset(grant.level, place.ceiling, permissions)
    : matchPreset(grant.level, permissions)
}
