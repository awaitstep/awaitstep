import { slugify } from '@awaitstep/ir'
import type { dashboardApi } from '../../lib/dashboard-api'
import type { ProjectSlugs } from '../../lib/dashboard-paths'
import { tabStorage } from '../../stores/ssr-safe-storage'

const KEY = 'awaitstep-first-project'

/** The project someone just started, which Steppy asks them to name. */
export interface FirstProject extends ProjectSlugs {
  id: string
  /** Steppy asked already: a page load later only opens the project. */
  asked?: boolean
}

/** Keeps it through the page loads between the names and Steppy. */
export function keepFirstProject(first: FirstProject): void {
  tabStorage().setItem(KEY, JSON.stringify(first))
}

function read(): FirstProject | null {
  try {
    const kept = JSON.parse(tabStorage().getItem(KEY) ?? 'null') as FirstProject | null
    // The id stays: a reload while a name is being saved has only the old address.
    if (kept) keepFirstProject({ ...kept, asked: true })
    return kept
  } catch {
    return null
  }
}

let taken: FirstProject | null | undefined

/** The one kept, if it is this one: to be asked about once, and after a reload only opened. */
export function takeFirstProject({ org, project }: ProjectSlugs): FirstProject | null {
  taken ??= read()
  return taken?.org === org && taken.project === project ? taken : null
}

type Api = Pick<typeof dashboardApi, 'getProjectAddress' | 'getProjectSlug' | 'updateProject'>

/** The project's address as the server has it. */
export async function firstProjectAddress(api: Api, first: FirstProject): Promise<string> {
  return (await api.getProjectAddress(first.id)).slug
}

/**
 * Renames it, address included; resolves to the address. `again` after a try
 * that failed: it may have been saved all the same, and the project's own
 * address would then count as taken.
 */
export async function nameFirstProject(
  api: Api,
  first: FirstProject,
  name: string,
  again: boolean,
): Promise<string> {
  const { id, org } = first
  const current = again ? await firstProjectAddress(api, first) : first.project
  // Its own address isn't free to anyone, itself included.
  const same = slugify(name, 'project') === current
  const slug = same ? current : (await api.getProjectSlug(org, name)).slug
  return (await api.updateProject(org, id, { name, slug })).slug
}
