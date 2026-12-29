import type { BuildPlace } from '@awaitstep/ir'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'

export interface WhereOption {
  value: string
  label: string
  place: WorkspaceSlugs
}

/** Every workspace to build in, named by its project, and by itself where that has several. */
export function whereOptions(org: string, places: readonly BuildPlace[]): WhereOption[] {
  return places.flatMap((project) =>
    project.workspaces.map((workspace) => ({
      value: `${project.slug}/${workspace.slug}`,
      label: project.workspaces.length > 1 ? `${project.name} / ${workspace.name}` : project.name,
      place: { org, project: project.slug, workspace: workspace.slug },
    })),
  )
}

/** The one last used: of the projects opened lately, the workspace opened last; else the first. */
function lastUsed(
  options: readonly WhereOption[],
  recentProjects: readonly string[],
  recentWorkspaces: (project: string) => readonly string[],
): WhereOption | null {
  for (const project of recentProjects) {
    const inIt = options.filter(({ place }) => place.project === project)
    const recent = recentWorkspaces(project)
    const last = recent.map((slug) => inIt.find(({ place }) => place.workspace === slug))
    const found = last.find(Boolean) ?? inIt[0]
    if (found) return found
  }
  return options[0] ?? null
}

/** Where a new chat starts: the workspace of the page, else the one last used in its project, else the one last used. */
export function startWhere(
  options: readonly WhereOption[],
  here: { project?: string; workspace?: string },
  recentProjects: readonly string[],
  recentWorkspaces: (project: string) => readonly string[],
): WhereOption | null {
  const inProject = options.filter(({ place }) => place.project === here.project)
  return (
    inProject.find(({ place }) => place.workspace === here.workspace) ??
    lastUsed(inProject, recentProjects, recentWorkspaces) ??
    lastUsed(options, recentProjects, recentWorkspaces)
  )
}
