import type {
  KeyAction,
  KeyLevel,
  KeyPermissions,
  KeyPreset,
  KeyResource,
} from '../../types/dashboard/api-keys'
import { KEY_PRESET_LABEL, countGrants, presetPermissions } from '../keys/parts/key-permissions'
import {
  KEY_ACTIONS,
  KEY_CATALOG,
  capToCeiling,
  cappedPresets,
  normalisePermissions,
} from '@awaitstep/ir'
import type { ConsentPage, ConsentPlace, ExistingGrant } from './grant-request'

// The consent page's choices and words: which place is picked first, what
// each preset gives once capped at the person's role, and the lines around them.

export type PresetChoice = KeyPreset | 'custom'

/** How long an approval lasts; the API sets the same. */
export const GRANT_DAYS = 30

/** What an app can ask the page to open on: all it can be given, or a list of permissions. */
export type AskedAccess = 'full' | KeyPermissions

/** What the signed authorization request says about itself. */
export interface OAuthRequestInfo {
  clientId: string | null
  /** Where the browser goes back to, e.g. `localhost:33418`. */
  returnHost: string | null
  /** When the signed request stops being accepted, in ms. */
  expiresAt: number | null
  /**
   * What the app said it needs, when it returns to this computer: everything it can be given
   * (`full`), or exactly these permissions. The page then opens on every project with that, and
   * short. An app that returns anywhere else can't ask.
   */
  asked: AskedAccess | null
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
    asked: returnsToThisComputer(text('redirect_uri')) ? readAsked(text('access')) : null,
  }
}

const RESOURCES = new Set<string>(
  Object.values(KEY_CATALOG).flatMap((level) => level.map((resource) => resource.id)),
)
const ACTIONS = new Set<string>(KEY_ACTIONS)

/** `full`, or `workflows:read,workflows:write`: a list with anything unknown in it asks for nothing. */
function readAsked(value: string | null): AskedAccess | null {
  if (!value) return null
  if (value === 'full') return 'full'
  const asked: KeyPermissions = {}
  for (const part of value.split(',')) {
    const [resource, action, ...rest] = part.split(':')
    if (!resource || !action || rest.length > 0) return null
    if (!RESOURCES.has(resource) || !ACTIONS.has(action)) return null
    const id = resource as KeyResource
    asked[id] = [...(asked[id] ?? []), action as KeyAction]
  }
  return asked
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

/** Everything each permission allows: writing also creates, deploying also takes down. */
const VERBS: Record<KeyAction, readonly string[]> = {
  read: ['see'],
  write: ['create', 'change'],
  delete: ['delete'],
  deploy: ['deploy', 'take down'],
  run: ['run'],
}
const NOUN: Record<KeyResource, string> = {
  projects: 'projects',
  members: 'members',
  connections: 'connections',
  resources: 'organization nodes and variables',
  workspaces: 'workspaces',
  workflows: 'workflows and functions',
  runs: 'run history',
  variables: 'variables',
  library: 'Library items',
  audit: 'the audit log',
}

/** "a", "a and b", "a, b and c". */
function joined(words: readonly string[], last: 'and' | 'or'): string {
  if (words.length < 2) return words[0] ?? ''
  return `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`
}

export interface BriefSummary {
  where: string
  /** The projects by name, when the line above only counts them. */
  names: string[]
  /** One line per thing it may touch: "See, create, change and delete workflows and functions". */
  can: string[]
  /** Everything the place offers that it does not get, in one or two sentences; null when it gets all. */
  cannot: string | null
  capNote: string | null
}

/**
 * What a short page shows in place of the pickers: where the app works and, in words, exactly
 * what Allow gives there and what it leaves out. Several projects are counted, never called
 * "every project": one made later is not included.
 */
export function briefSummary(
  org: string,
  picked: readonly ConsentPlace[],
  permissions: KeyPermissions,
  asked: AskedAccess | null = null,
): BriefSummary {
  const projects = picked.length > 1 && picked.every((one) => one.level === 'project')
  const level = pickedPlace(picked)?.level ?? 'project'
  const given = normalisePermissions(level, permissions)
  const can: string[] = []
  /** What it lacks, by the verbs, so that things lacking the same are named together. */
  const partly = new Map<string, string[]>()
  const none: string[] = []
  // Workflows first: whoever reads one line reads the strongest permission.
  const byWeight = [...KEY_CATALOG[level]].sort(
    (a, b) => Number(b.id === 'workflows') - Number(a.id === 'workflows'),
  )
  for (const resource of byWeight) {
    const has = given[resource.id] ?? []
    const lacks = resource.actions.filter((action) => !has.includes(action))
    const verbs = (actions: readonly KeyAction[], last: 'and' | 'or') =>
      joined(
        actions.flatMap((action) => VERBS[action]),
        last,
      )
    if (has.length > 0) {
      const line = `${verbs(has, 'and')} ${NOUN[resource.id]}`
      can.push(line.charAt(0).toUpperCase() + line.slice(1))
      if (lacks.length > 0) {
        const lacking = verbs(lacks, 'or')
        partly.set(lacking, [...(partly.get(lacking) ?? []), NOUN[resource.id]])
      }
    } else none.push(NOUN[resource.id])
  }
  const limits = [...partly].map(([lacking, nouns]) => `${lacking} ${joined(nouns, 'or')}`)
  const left = [
    ...(limits.length > 0 ? [`It can’t ${limits.join(', or ')}.`] : []),
    ...(none.length > 0 ? [`It has no access to ${joined(none, 'or')}.`] : []),
  ]
  return {
    where: projects ? `${projectCount(picked.length)} in ${org}` : whereOf(org, picked),
    names: projects ? picked.map((one) => one.name) : [],
    can,
    cannot: left.length > 0 ? left.join(' ') : null,
    // A list that their role gives in full was not capped, whatever else the role lacks.
    capNote:
      asked && asked !== 'full' && !givesMore(given, normalisePermissions(level, asked))
        ? null
        : capLine(picked),
  }
}

/** An organization with no project yet, seen by someone who may create one there. */
export function lacksProjects(page: ConsentPage): boolean {
  const whole = page.places.find((place) => place.level === 'organization' && !place.refusal)
  return (
    !!whole?.ceiling.projects?.includes('write') &&
    !page.places.some((place) => place.level === 'project')
  )
}

/**
 * What an app that said what it needs gets at a place: its list as far as the
 * place and the person's role there allow, or the widest ready-made access.
 * The person picks where; this part isn't theirs to widen or narrow.
 */
export function askedChoice(
  place: ConsentPlace,
  asked: AskedAccess,
): { choice: PresetChoice; custom: KeyPermissions } {
  if (asked !== 'full') {
    return {
      choice: 'custom',
      custom: capToCeiling(place.ceiling, normalisePermissions(place.level, asked)),
    }
  }
  const widest =
    presetChoices(place)
      .filter((choice) => choice !== 'custom')
      .at(-1) ?? 'read'
  return {
    choice: widest,
    custom: permissionsFor(place, 'read', presetPermissions(place.level, 'read')),
  }
}

/**
 * What the page opens on: the places the app already has, where the person
 * can still give them, with the access it has there now, so that adding a
 * project never lowers it unnoticed. Otherwise the first place they can give,
 * Read only. For an app that said what it needs (a command-line tool that
 * works across a repository) it is every project they can give, or the one
 * workspace the page would open on for someone with no project to give: with exactly
 * the permissions it listed, as far as their roles reach, whatever it had
 * before; or, where it asked for everything, at the widest preset their roles
 * leave. It is only where the page opens: the person still sees it, and can
 * change it, before allowing.
 */
export function startOf(
  page: ConsentPage,
  asked: AskedAccess | null = null,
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
  // Every project; for someone with none to give, the workspace the page would open on.
  const everyProject = open.filter((one) => one.level === 'project')
  const first = defaultPlace(page.places)
  const projects = !asked
    ? []
    : everyProject.length > 0
      ? everyProject
      : first?.level === 'workspace'
        ? [first]
        : []
  const all = pickedPlace(projects)
  if (asked && asked !== 'full') {
    const start = all && askedChoice(all, asked)
    if (all && start && countGrants(all.level, start.custom) > 0) {
      return { picked: projects, ...start }
    }
    // Its list gives nothing there: one place where it does, if there is one. Otherwise there
    // is nothing to give here, and it is never given something else in its place.
    const one = open.find(
      (place) =>
        place.level !== 'organization' &&
        countGrants(place.level, askedChoice(place, asked).custom) > 0,
    )
    return one ? { picked: [one], ...askedChoice(one, asked) } : null
  }
  const place = pickedPlace(had)
  if (existing && place) {
    const choice = presetChoices(place).includes(existing.access) ? existing.access : 'custom'
    return { picked: had, choice, custom: capToCeiling(place.ceiling, existing.permissions) }
  }
  if (all && asked === 'full') {
    return { picked: projects, ...askedChoice(all, asked) }
  }
  // Nor is an app that asked for the widest access given the organization's own things instead.
  if (!first || asked) return null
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
