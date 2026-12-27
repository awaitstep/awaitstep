import type { Project, Workspace } from '../types.js'

export interface NewProject {
  id: string
  organizationId: string
  name: string
  slug: string
  description?: string
  defaultWorkspaceId: string
  createdBy?: string | null
}

/** A new project's row and its Default workspace's: a project is never without one. */
export function newProjectRows(
  data: NewProject,
  now: string,
): { project: Project; workspace: Workspace } {
  return {
    project: {
      id: data.id,
      organizationId: data.organizationId,
      name: data.name,
      slug: data.slug,
      description: data.description ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now,
      updatedAt: now,
    },
    workspace: {
      id: data.defaultWorkspaceId,
      projectId: data.id,
      name: 'Default',
      slug: 'default',
      description: null,
      colour: 'green',
      createdBy: data.createdBy ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now,
      updatedAt: now,
    },
  }
}
