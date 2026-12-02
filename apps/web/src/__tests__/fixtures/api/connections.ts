import type { ConnectionAccount, ConnectionSummary } from '@awaitstep/ir'
import type { ConnectionRow, ProjectRow, SeedDb } from '../seed/rows'

// Cloudflare accounts, as the extension hooks read them, projected from the seed. Tokens are never checked: a stored one
// reads as working.

const suffix = (row: ConnectionRow) => row.accountId.slice(-4)
const personName = (seed: SeedDb, id: string) => seed.people.find((p) => p.id === id)?.name ?? null

function serves(row: ConnectionRow, project: ProjectRow): boolean {
  if (row.projectId) return row.projectId === project.id
  return row.projects === 'all' || row.projects.includes(project.id)
}

/** `GET /connections`: the org's shared accounts, optionally only those serving a project. */
export function orgConnections(
  seed: SeedDb,
  orgId: string,
  projectSlug?: string,
): ConnectionSummary[] {
  const project = projectSlug
    ? seed.projects.find((p) => p.orgId === orgId && p.slug === projectSlug)
    : undefined
  return seed.connections
    .filter((c) => c.orgId === orgId && !c.projectId)
    .filter((c) => !projectSlug || (project !== undefined && serves(c, project)))
    .map((c) => ({
      id: c.id,
      provider: 'cloudflare',
      name: c.name,
      createdByName: personName(seed, c.addedBy),
      accountSuffix: suffix(c),
      allProjects: c.projects === 'all',
      projects:
        c.projects === 'all'
          ? []
          : c.projects.flatMap((id) => {
              const p = seed.projects.find((row) => row.id === id)
              return p ? [{ id: p.id, name: p.name, slug: p.slug }] : []
            }),
      authKind: 'api-token',
      canDeploy: true,
      hiddenProjects: 0,
      tokenStatus: 'active',
      tokenExpiresAt: c.tokenExpiresAt,
      tokenCheckedAt: null,
      deployments: { count: c.deployments, lastAt: c.lastDeployAt },
      createdAt: '2026-09-01T09:00:00.000Z',
      updatedAt: c.lastDeployAt ?? '2026-09-01T09:00:00.000Z',
    }))
}

/** `GET /connections/accounts`: the same accounts, cut to the picker's row. */
export function orgAccounts(seed: SeedDb, orgId: string): ConnectionAccount[] {
  return seed.connections
    .filter((c) => c.orgId === orgId && !c.projectId)
    .map((c) => ({
      id: c.id,
      name: c.name,
      accountSuffix: suffix(c),
      authKind: 'api-token',
      canDeploy: true,
      tokenStatus: 'active',
    }))
}
