import { format } from 'date-fns'
import type { KeyExpiry, KeyExpiryPreset } from '../../../types/dashboard/api-keys'

/** The menu item that shows the date the key has now. */
export const CURRENT_ITEM = 'current'
/** The menu item that shows a picked date, and the one that opens the calendar. */
export const PICKED_ITEM = 'picked'
export const CUSTOM_ITEM = 'custom'

const PRESETS: { value: KeyExpiryPreset; label: string }[] = [
  { value: '1h', label: 'In 1 hour' },
  { value: '12h', label: 'In 12 hours' },
  { value: '1d', label: 'In 1 day' },
  { value: '7d', label: 'In 7 days' },
  { value: '30d', label: 'In 30 days' },
]

/** A stored expiry as a choice of the menu. */
export function expiryOf(expiresAt: string | null): KeyExpiry {
  return expiresAt === null ? 'never' : { at: new Date(expiresAt) }
}

export function sameExpiry(a: KeyExpiry, b: KeyExpiry): boolean {
  if (typeof a === 'object' && typeof b === 'object') return a.at.getTime() === b.at.getTime()
  return a === b
}

const dateLabel = (at: Date) => format(at, 'MMM d, yyyy, p')

/**
 * The "Expires" menu for a key's current expiry: the presets, the picked date
 * as its own selected item once there is one, "Custom…" to pick (again), Never.
 * The date a key has now, `current`, stays listed first to go back to.
 */
export function expiryMenu(
  expiry: KeyExpiry,
  current?: KeyExpiry,
): {
  value: string
  options: { value: string; label: string }[]
} {
  const now = typeof current === 'object' ? current.at : null
  const isCurrent = now !== null && sameExpiry(expiry, { at: now })
  const picked = typeof expiry === 'object' && !isCurrent ? expiry.at : null
  return {
    value: typeof expiry !== 'object' ? expiry : isCurrent ? CURRENT_ITEM : PICKED_ITEM,
    options: [
      ...(now ? [{ value: CURRENT_ITEM, label: dateLabel(now) }] : []),
      ...PRESETS,
      ...(picked ? [{ value: PICKED_ITEM, label: dateLabel(picked) }] : []),
      { value: CUSTOM_ITEM, label: 'Custom…' },
      { value: 'never', label: 'Never' },
    ],
  }
}
