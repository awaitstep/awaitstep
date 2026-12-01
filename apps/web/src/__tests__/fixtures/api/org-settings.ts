import type { ApiPersonAccess } from '../../../lib/dashboard-api'
import type { SeedDb } from '../seed/rows'

// Org Settings' reads, projected from the seed: one person's access across
// the org's projects and workspaces.

export function personAccess(seed: SeedDb, orgId: string, userId: string): ApiPersonAccess | null {
  const membership = seed.orgMembers.find((m) => m.orgId === orgId && m.userId === userId)
  const person = seed.people.find((p) => p.id === userId)
  if (!membership || !person) return null
  const projects = seed.projects.filter((p) => p.orgId === orgId)
  return {
    person: { id: person.id, name: person.name, email: person.email, image: person.image ?? null },
    joinedAt: membership.joinedAt,
    orgRole: membership.role,
    addToProjectId: null,
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      workspaces: seed.workspaces
        .filter((w) => w.projectId === p.id)
        .map((w) => ({ id: w.id, slug: w.slug, name: w.name, colour: w.colour })),
    })),
    projectRoles: Object.fromEntries(
      seed.projectMembers
        .filter((pm) => pm.userId === userId && projects.some((p) => p.id === pm.projectId))
        .map((pm) => [pm.projectId, pm.role]),
    ),
    workspaceRoles: Object.fromEntries(
      seed.workspaceMembers
        .filter((wm) => wm.userId === userId)
        .map((wm) => [wm.workspaceId, wm.role]),
    ),
  }
}
