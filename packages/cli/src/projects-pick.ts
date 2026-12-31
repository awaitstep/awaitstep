import type { ReachPlace } from './instance.js'

/** A project a sign-in reaches, as the picker lists it and the config file names it. */
export interface ProjectChoice {
  /** `organization/project`, by slug: the project's folder under the workflows folder. */
  path: string
  name: string
}

const projectSlugOf = (place: ReachPlace) =>
  place.kind === 'project' ? place.slug : place.kind === 'workspace' ? place.projectSlug : null

/** The projects to choose from: each one given whole, or through one of its workspaces. */
export function projectChoices(places: readonly ReachPlace[]): ProjectChoice[] {
  const organization = places.find((place) => place.kind === 'organization')
  if (!organization) return []
  const choices = new Map<string, ProjectChoice>()
  for (const place of places) {
    const slug = projectSlugOf(place)
    if (!slug) continue
    const path = `${organization.slug}/${slug}`
    // A project given whole has its own name; one known only by a workspace is shown by its slug.
    if (place.kind === 'project') choices.set(path, { path, name: place.name })
    else if (!choices.has(path)) choices.set(path, { path, name: slug })
  }
  return [...choices.values()].sort((a, b) => a.path.localeCompare(b.path))
}

/** The places of the picked projects alone; every place when nothing was picked. */
export function pickedPlaces(
  places: readonly ReachPlace[],
  picked: readonly string[] | undefined,
): ReachPlace[] {
  if (!picked) return [...places]
  const organization = places.find((place) => place.kind === 'organization')
  if (!organization) return []
  const wanted = new Set(picked)
  return places.filter((place) => {
    const slug = projectSlugOf(place)
    return slug === null || wanted.has(`${organization.slug}/${slug}`)
  })
}

export type PickAnswer =
  /** `all`: every project, also ones added later. */
  | { kind: 'all' }
  | { kind: 'picked'; paths: string[] }
  /** Nothing typed: what was picked before stays. */
  | { kind: 'kept' }
  | { kind: 'unreadable'; message: string }

/** What a typed answer picks: `all`, or the list's numbers (`1 3`, `1,3`, `2-4`). */
export function readPick(answer: string, choices: readonly ProjectChoice[]): PickAnswer {
  const text = answer.trim().toLowerCase()
  if (text === '') return { kind: 'kept' }
  if (text === 'all' || text === 'a') return { kind: 'all' }
  const numbers = new Set<number>()
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(part)
    const from = Number(range?.[1])
    const to = Number(range?.[2] ?? range?.[1])
    if (!range || from < 1 || to > choices.length || from > to) {
      return {
        kind: 'unreadable',
        message: `Type numbers from 1 to ${choices.length}, such as "1 2", or "all".`,
      }
    }
    for (let n = from; n <= to; n++) numbers.add(n)
  }
  if (numbers.size === 0) {
    return {
      kind: 'unreadable',
      message: `Type numbers from 1 to ${choices.length}, such as "1 2", or "all".`,
    }
  }
  return {
    kind: 'picked',
    paths: [...numbers].sort((a, b) => a - b).map((n) => choices[n - 1]!.path),
  }
}

/** Projects named on the command line (`organization/project`), in the list's order; the ones out of reach are refused by name. */
export function readNames(
  names: readonly string[],
  choices: readonly ProjectChoice[],
): { paths: string[] } | { unknown: string[] } {
  const known = new Set(choices.map((choice) => choice.path))
  const unknown = names.filter((name) => !known.has(name))
  if (unknown.length > 0) return { unknown }
  const wanted = new Set(names)
  return { paths: choices.map((choice) => choice.path).filter((path) => wanted.has(path)) }
}

/** The config file's text with the pick written in; every other setting stays as it was. */
export function withProjects(configText: string, picked: readonly string[] | undefined): string {
  const { projects: _dropped, ...rest } = JSON.parse(configText) as Record<string, unknown>
  return JSON.stringify(picked ? { ...rest, projects: picked } : rest, null, 2) + '\n'
}
