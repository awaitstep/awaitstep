import type { KeyLevel, KeyPermissions, KeyPreset } from '../../types/dashboard/api-keys'
import { KEY_PRESET_LABEL, countGrants, presetPermissions } from '../keys/parts/key-permissions'
import { capToCeiling, cappedPresets } from '@awaitstep/ir'
import type { ConsentPage, ConsentPlace, ExistingGrant } from './grant-request'

// The consent page's choices and words: which place is picked first, what
// each preset gives once capped at the person's role, and the lines around them.

export type PresetChoice = KeyPreset | 'custom'

/** How long an approval lasts; the API sets the same. */
export const GRANT_DAYS = 30

/** What the signed authorization request says about itself. */
export interface OAuthRequestInfo {
  clientId: string | null
  /** Where the browser goes back to, e.g. `localhost:33418`. */
  returnHost: string | null
  /** When the signed request stops being accepted, in ms. */
  expiresAt: number | null
  /**
   * The app asked to start on everything it can be given (every project, at the most their role
   * allows) and it returns to this computer. An app that returns anywhere else can't ask for it.
   */
  startFull: boolean
}

/** From the route's parsed search, where numbers may already be numbers. */
export function readOAuthRequest(search: Record<string, unknown>): OAuthRequestInfo {
  const text = (name: string) => {
    const value = search[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : null
  }
  const exp = Number(text('exp'))
  return {
    clientId: text('client_id'),
    returnHost: hostOf(text('redirect_uri')),
    expiresAt: Number.isFinite(exp) && exp > 0 ? exp * 1000 : null,
    startFull: text('access') === 'full' && returnsToThisComputer(text('redirect_uri')),
  }
}

const THIS_COMPUTER = new Set(['127.0.0.1', '[::1]', 'localhost'])

function returnsToThisComputer(url: string | null): boolean {
  if (!url) return false
  try {
    return THIS_COMPUTER.has(new URL(url).hostname)
  } catch {
    return false
  }
}

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).host || null
  } catch {
    return null
  }
}

export function isRequestExpired(info: OAuthRequestInfo, now: number): boolean {
  return info.expiresAt !== null && info.expiresAt <= now
}

/** The first place they can give access to, projects and workspaces before the organization. */
export function defaultPlace(places: ConsentPlace[]): ConsentPlace | null {
  const open = places.filter((place) => !place.refusal)
  return open.find((place) => place.level !== 'organization') ?? open[0] ?? null
}

/** The presets their role leaves distinct here (a viewer gets Read only), then Custom. */
export function presetChoices(place: ConsentPlace): PresetChoice[] {
  return [...cappedPresets(place.level, place.ceiling), 'custom']
}

/** Whether their role keeps them below Full access here. */
export function isCapped(place: ConsentPlace): boolean {
  return (
    countGrants(place.level, place.ceiling) <
    countGrants(place.level, presetPermissions(place.level, 'full'))
  )
}

/** What the grant asks for: the preset, or the custom ticks, never above their role. */
export function permissionsFor(
  place: ConsentPlace,
  choice: PresetChoice,
  custom: KeyPermissions,
): KeyPermissions {
  const asked = choice === 'custom' ? custom : presetPermissions(place.level, choice)
  return capToCeiling(place.ceiling, asked)
}

/** Whether `next` holds a permission `had` does not. */
function givesMore(had: KeyPermissions, next: KeyPermissions): boolean {
  const before = had as Record<string, readonly string[] | undefined>
  return Object.entries(next as Record<string, readonly string[] | undefined>).some(
    ([resource, actions]) => (actions ?? []).some((action) => !before[resource]?.includes(action)),
  )
}

/**
 * The choice after the place changes. A preset the new place doesn't offer
 * falls back to Read only, and so does any choice once nothing is picked. A preset that would now reach further than it did
 * (a project with a lower role was unticked, so the cap went up) is kept as
 * Custom with what it held, so nothing is added that the person didn't tick.
 */
export function choiceAfterPick(
  from: ConsentPlace | null,
  to: ConsentPlace,
  choice: PresetChoice,
  custom: KeyPermissions,
): { choice: PresetChoice; custom: KeyPermissions } {
  const read = () => permissionsFor(to, 'read', presetPermissions(to.level, 'read'))
  // Nothing was picked (every project unticked): what was ticked before held for other places.
  if (!from || !presetChoices(to).includes(choice)) return { choice: 'read', custom: read() }
  if (from.level !== to.level) {
    return { choice: choice === 'custom' ? 'read' : choice, custom: read() }
  }
  const had = permissionsFor(from, choice, custom)
  if (choice === 'custom') return { choice, custom: permissionsFor(to, 'custom', custom) }
  if (givesMore(had, permissionsFor(to, choice, custom))) {
    return { choice: 'custom', custom: permissionsFor(to, 'custom', had) }
  }
  return { choice, custom: read() }
}

export const PRESET_TITLE: Record<PresetChoice, string> = {
  ...KEY_PRESET_LABEL,
  custom: 'Custom',
}

export function presetDescription(
  choice: PresetChoice,
  level: KeyLevel,
  capped: boolean,
  customCount: number | null,
): string {
  const org = level === 'organization'
  switch (choice) {
    case 'read':
      return org ? 'See projects, members and settings.' : 'See everything, change nothing.'
    case 'deploy-run':
      return 'Also deploy, take down and run workflows.'
    case 'full':
      if (org) return 'Also change projects and settings.'
      return capped ? 'Everything your role allows here.' : 'Also create, change and delete.'
    case 'custom':
      return customCount === null ? 'Pick each permission.' : permissionCount(customCount)
  }
}

export function permissionCount(count: number): string {
  return `${count} ${count === 1 ? 'permission' : 'permissions'}`
}

/**
 * What a click in the picker makes of the picks: a project is ticked or
 * unticked beside other projects; a workspace or the organization replaces
 * everything, and a project replaces them. So a mix is never made.
 */
export function togglePick(picked: readonly ConsentPlace[], place: ConsentPlace): ConsentPlace[] {
  if (place.level !== 'project') return [place]
  const projects = picked.filter((one) => one.level === 'project')
  return projects.some((one) => one.key === place.key)
    ? projects.filter((one) => one.key !== place.key)
    : [...projects, place]
}

/**
 * The picks as the one place the choices are made for: itself when one is
 * picked; for several projects, a project whose ceiling is what every one of
 * their ceilings allows. Null when nothing is picked.
 */
export function pickedPlace(picked: readonly ConsentPlace[]): ConsentPlace | null {
  const [first, ...rest] = picked
  if (!first) return null
  if (rest.length === 0) return first
  return {
    ...first,
    key: picked.map((place) => place.key).join('+'),
    name: listNames(picked.map((place) => place.name)),
    projectId: null,
    ceiling: rest.reduce((ceiling, place) => capToCeiling(place.ceiling, ceiling), first.ceiling),
  }
}

/** "A", "A and B", "A, B and C". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** Past this many, a line counts the projects and their names go under it as tags. */
const NAMED_PROJECTS = 3

/** The line under the picker; null for the organization, which gets a warning instead, and for no pick. */
export function reachLine(picked: readonly ConsentPlace[]): string | null {
  const [place] = picked
  if (!place) return null
  if (picked.length > 1) {
    const where =
      picked.length > NAMED_PROJECTS
        ? `${picked.length} projects`
        : listNames(picked.map((one) => one.name))
    return `Every workspace in ${where}, including new workspaces.`
  }
  switch (place.level) {
    case 'organization':
      return null
    case 'project':
      return `Every workspace in ${place.name}, including new ones.`
    case 'workspace':
      return `Only the ${place.name} workspace.`
  }
}

/** Every project's name, shown under a line that only counts them. */
export function reachTags(picked: readonly ConsentPlace[]): string[] {
  return picked.length > NAMED_PROJECTS ? picked.map((place) => place.name) : []
}

const ROLE_WORD = { admin: 'an Admin', editor: 'an Editor', viewer: 'a Viewer' } as const

/**
 * Why the choices stop where they do, or null when the person may give
 * everything: for several projects, the one (or two, where they are the same
 * there) whose role caps the access.
 */
export function capLine(picked: readonly ConsentPlace[]): string | null {
  const capping = picked.filter(isCapped)
  const [first, second] = capping
  if (!first) return null
  if (picked.length === 1) {
    return `Capped at what you can do as ${ROLE_WORD[first.role ?? 'editor']}. Changing variables and settings stays with admins.`
  }
  const sameRole = capping.every((place) => place.role === first.role)
  if (capping.length > 2 || !sameRole || !first.role) return 'Capped at your role in each project.'
  const where = second ? `${first.name} and ${second.name}` : first.name
  return `Capped at what you can do in ${where}, where you’re ${ROLE_WORD[first.role]}.`
}

/** The button's words for several projects: "3 projects". */
export const projectCount = (count: number) => `${count} ${count === 1 ? 'project' : 'projects'}`

/** "Acme › Sales & Marketing › Sales", or "Acme › Support and Platform" for several projects. */
export function whereOf(org: string, picked: readonly ConsentPlace[]): string {
  const [place] = picked
  if (!place || place.level === 'organization') return org
  if (picked.length > 1) return `${org} › ${listNames(picked.map((one) => one.name))}`
  if (place.level === 'project') return `${org} › ${place.name}`
  return `${org} › ${place.projectName ?? ''} › ${place.name}`
}

/** What a preset lets the app do, said on its own, where the other presets aren't listed above it. */
function presetMeaning(choice: PresetChoice, capped: boolean): string | null {
  switch (choice) {
    case 'read':
      return 'See everything, change nothing.'
    case 'deploy-run':
      return 'See everything. Deploy, take down and run workflows.'
    case 'full':
      return capped
        ? 'Everything your role allows here.'
        : 'Create, change, delete, deploy and run.'
    case 'custom':
      return null
  }
}

export interface BriefSummary {
  access: string
  /** What that access lets the app do; null for Custom, whose count says it. */
  means: string | null
  where: string
  /** The projects by name, when the line above only counts them. */
  names: string[]
  capNote: string | null
}

/**
 * What a short page shows in place of the pickers: what the app may do, and where.
 * Several projects are counted, never called "every project": one made later is not included.
 */
export function briefSummary(
  org: string,
  picked: readonly ConsentPlace[],
  choice: PresetChoice,
  count: number,
): BriefSummary {
  const projects = picked.length > 1 && picked.every((one) => one.level === 'project')
  const place = pickedPlace(picked)
  return {
    access: choice === 'custom' ? permissionCount(count) : PRESET_TITLE[choice],
    means: presetMeaning(choice, !!place && isCapped(place)),
    where: projects ? `${projectCount(picked.length)} in ${org}` : whereOf(org, picked),
    names: projects ? picked.map((one) => one.name) : [],
    capNote: capLine(picked),
  }
}

/**
 * What the page opens on: the places the app already has, where the person
 * can still give them, with the access it has there now, so that adding a
 * project never lowers it unnoticed. Otherwise the first place they can give,
 * Read only; or, for an app that asked to start full (a command-line tool that
 * works across a repository), every project they can give, at the widest
 * preset their roles leave. It is only where the page opens: the person still
 * sees and changes it before allowing.
 */
export function startOf(
  page: ConsentPage,
  startFull = false,
): {
  picked: ConsentPlace[]
  choice: PresetChoice
  custom: KeyPermissions
} | null {
  const open = page.places.filter((place) => !place.refusal)
  const existing = page.existing
  const had = existing
    ? existing.level === 'organization'
      ? open.filter((place) => place.level === 'organization')
      : open.filter((place) => existing.places.some((one) => one.key === place.key))
    : []
  const place = pickedPlace(had)
  if (existing && place) {
    const choice = presetChoices(place).includes(existing.access) ? existing.access : 'custom'
    return { picked: had, choice, custom: capToCeiling(place.ceiling, existing.permissions) }
  }
  const projects = startFull ? open.filter((one) => one.level === 'project') : []
  const all = pickedPlace(projects)
  if (all) {
    const widest =
      presetChoices(all)
        .filter((choice) => choice !== 'custom')
        .at(-1) ?? 'read'
    return {
      picked: projects,
      choice: widest,
      custom: permissionsFor(all, 'read', presetPermissions(all.level, 'read')),
    }
  }
  const first = defaultPlace(page.places)
  if (!first) return null
  return {
    picked: [first],
    choice: 'read',
    custom: permissionsFor(first, 'read', presetPermissions(first.level, 'read')),
  }
}

export const LEVEL_NAME: Record<KeyLevel, string> = {
  organization: 'Organization',
  project: 'Project',
  workspace: 'Workspace',
}

/** "2 Jan 2027". */
export function formatDay(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** The existing grant in words: its preset (or Custom), where, and until when. */
export function describeExisting(existing: ExistingGrant): {
  access: string
  /** " access" after a preset whose name doesn't already end in it ("Full access"). */
  accessWord: string
  place: string
  until: string | null
} {
  const names = existing.places.map((place) => place.name)
  const access = PRESET_TITLE[existing.access]
  return {
    access,
    accessWord: access.endsWith('access') ? '' : ' access',
    place:
      existing.level === 'organization' || names.length === 0
        ? 'the whole organization'
        : names.length > 2
          ? `${names.length} projects`
          : listNames(names),
    until: existing.expiresAt ? formatDay(new Date(existing.expiresAt)) : null,
  }
}
