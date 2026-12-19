import { format } from 'date-fns'
import { countGrants, matchPreset } from '@awaitstep/ir'
import { timeAgoOrDay } from '../../lib/time'
import type { ConnectedApp } from '../../types/dashboard/account'
import { KEY_PRESET_LABEL, grantLines, type GrantLine } from '../keys/parts/key-permissions'

/** "Deploy & run" when the grid is a preset, else "3 permissions". */
export function appAccess(app: ConnectedApp): string {
  const preset = matchPreset(app.level, app.permissions)
  if (preset !== 'custom') return KEY_PRESET_LABEL[preset]
  const count = countGrants(app.level, app.permissions)
  return count === 1 ? '1 permission' : `${count} permissions`
}

const HIDDEN_PLACE = 'a place you can no longer open'

/** "Acme › Project 101 › Sales", several places joined; the whole organization when it has none. */
export function appWhere(app: ConnectedApp): string {
  if (app.places.length === 0) return `${app.organizationName} · the whole organization`
  const places = app.places.map((place) => {
    if (!place.name) return HIDDEN_PLACE
    return place.projectName ? `${place.projectName} › ${place.name}` : place.name
  })
  return `${app.organizationName} › ${places.join(', ')}`
}

/** Whether the app's access has run out: it stays listed, marked, until it drops off. */
export function appExpired(app: ConnectedApp, now: Date = new Date()): boolean {
  return app.expiresAt !== null && new Date(app.expiresAt).getTime() <= now.getTime()
}

/** "Connected 18 Dec · until 17 Jan", or "· ended 12 Dec" once it has run out. */
export function appDates(app: ConnectedApp, now: Date = new Date()): string {
  const connected = `Connected ${format(new Date(app.createdAt), 'd MMM')}`
  if (!app.expiresAt) return connected
  const end = format(new Date(app.expiresAt), 'd MMM')
  return `${connected} · ${appExpired(app, now) ? 'ended' : 'until'} ${end}`
}

/** "Used 4m ago", or "Never used". */
export function appUsed(app: ConnectedApp, now: Date = new Date()): string {
  if (!app.lastUsedAt) return 'Never used'
  const when = timeAgoOrDay(app.lastUsedAt, now)
  return `Used ${when === 'Yesterday' ? 'yesterday' : when}`
}

/** What the app may do, one resource at a time. */
export function appGrants(app: ConnectedApp): GrantLine[] {
  return grantLines(app.level, app.permissions)
}

function hostOf(address: string): string {
  try {
    return new URL(address).host || address
  } catch {
    return address
  }
}

/**
 * Every host the app's sign-in may send the browser back to. The app picks one
 * from its registered list at each sign-in, so naming only the first could
 * reassure about the wrong one.
 */
export function appCallbacks(app: ConnectedApp): string[] {
  return [...new Set(app.redirectUris.map(hostOf))]
}
