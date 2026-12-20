import {
  agentGrantCeiling,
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
}

function placeAt(
  level: KeyLevel,
  base: Omit<ConsentPlace, 'level' | 'refusal' | 'ceiling'>,
  reach: ReturnType<typeof agentGrantCeiling>,
): ConsentPlace {
  return reach.allowed
    ? { ...base, level, refusal: null, ceiling: reach.ceiling }
    : { ...base, level, refusal: reach.reason, ceiling: {} }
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
    ),
  )
  return places
}

/** Where a grant sits among the places, by the key the picker uses. */
function placeKeyOf(grant: Pick<LiveOAuthGrant, 'level' | 'placeId'>): string {
  if (grant.level === 'organization') return 'org'
  return `${grant.level === 'project' ? 'p' : 'w'}:${grant.placeId}`
}

/**
 * What an app already has, as the consent page names it: the preset it
 * matches once capped at the person's role there (a viewer's Read only is
 * read cells only), or Custom.
 */
export function existingAccess(
  places: readonly ConsentPlace[],
  grant: Pick<LiveOAuthGrant, 'level' | 'placeId' | 'permissions'>,
): KeyPreset | 'custom' {
  const permissions = parseKeyPermissions(grant.permissions) ?? {}
  const place = places.find((candidate) => candidate.key === placeKeyOf(grant))
  // A place they can no longer give access to has no ceiling: name the cells as they are.
  return place && !place.refusal
    ? matchCappedPreset(grant.level, place.ceiling, permissions)
    : matchPreset(grant.level, permissions)
}
