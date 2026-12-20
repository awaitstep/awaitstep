import type { KeyLevel, KeyPermissions, KeyPreset } from '../../types/dashboard/api-keys'
import { KEY_PRESET_LABEL, countGrants, presetPermissions } from '../keys/parts/key-permissions'
import { capToCeiling, cappedPresets } from '@awaitstep/ir'
import type { ConsentPlace, ExistingGrant } from './grant-request'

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

/** The line under the picker; null for the organization, which gets a warning instead. */
export function reachLine(place: ConsentPlace): string | null {
  switch (place.level) {
    case 'organization':
      return null
    case 'project':
      return `Every workspace in ${place.name}, including new ones.`
    case 'workspace':
      return `Only the ${place.name} workspace.`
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
  place: string
  until: string | null
} {
  return {
    access: PRESET_TITLE[existing.access],
    place: existing.placeName ?? 'the whole organization',
    until: existing.expiresAt ? formatDay(new Date(existing.expiresAt)) : null,
  }
}
