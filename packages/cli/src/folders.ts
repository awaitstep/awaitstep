import type { ReachPlace, WorkflowRow, WorkspaceRow } from './instance.js'

/** Where each workflow is kept: `<organization>/<project>/<workspace>/<workflow>`. Pure. */

/** A folder name from a workflow's name: lowercase words joined by dashes. */
export function folderName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug === '' ? 'workflow' : slug
}

/**
 * A slug as one folder name. Slugs are the instance's to choose, so one that
 * is not a plain name (`..`, a path, a hidden file) is made into one and can
 * never lead out of the project.
 */
export function slugFolder(slug: string): string {
  return /^[a-z0-9][a-z0-9_-]{0,99}$/i.test(slug) ? slug : folderName(slug)
}

export interface WorkspaceFolder {
  projectId: string
  workspaceId: string
  /** `<organization>/<project>/<workspace>` */
  path: string
}

/**
 * The workspace folders a sign-in reaches: every workspace of each project
 * it was given (`workspacesOf`), and each workspace given on its own.
 */
export function workspaceFolders(
  places: readonly ReachPlace[],
  workspacesOf: ReadonlyMap<string, readonly WorkspaceRow[]>,
): WorkspaceFolder[] {
  const organization = places.find((place) => place.kind === 'organization')
  if (!organization) return []
  const folders = new Map<string, WorkspaceFolder>()
  for (const place of places) {
    if (place.kind === 'project') {
      for (const workspace of workspacesOf.get(place.id) ?? []) {
        folders.set(workspace.id, {
          projectId: place.id,
          workspaceId: workspace.id,
          path: [organization.slug, place.slug, workspace.slug].map(slugFolder).join('/'),
        })
      }
    } else if (place.kind === 'workspace' && place.projectId && place.projectSlug) {
      folders.set(place.id, {
        projectId: place.projectId,
        workspaceId: place.id,
        path: [organization.slug, place.projectSlug, place.slug].map(slugFolder).join('/'),
      })
    }
  }
  return [...folders.values()].sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * A folder for each workflow of one workspace. A workflow that already has a
 * folder (`known`: workflow id → folder name, read from disk) keeps it, so a
 * rename on the instance never moves files; two workflows whose names make
 * the same folder are told apart by the start of their ids.
 */
export function workflowFolders(
  workflows: readonly WorkflowRow[],
  known: ReadonlyMap<string, string>,
  /** Folder names in use by something else, such as a workflow started here and not pushed yet. */
  inUse: Iterable<string> = [],
): Map<string, string> {
  const folders = new Map<string, string>()
  const taken = new Set([...known.values(), ...inUse])
  for (const workflow of workflows) {
    const kept = known.get(workflow.id)
    if (kept !== undefined) folders.set(workflow.id, kept)
  }
  for (const workflow of [...workflows].sort((a, b) => a.id.localeCompare(b.id))) {
    if (folders.has(workflow.id)) continue
    const base = folderName(workflow.name)
    const idPart = workflow.id
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 6)
    const name = taken.has(base) ? `${base}-${idPart}` : base
    taken.add(name)
    folders.set(workflow.id, name)
  }
  return folders
}
