import type { ComponentProps } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Avatar } from '../ui/avatar'

/**
 * A marker on an entry's icon. `description` completes the accessible name
 * ("Inbox, 3 unread notifications"), since the marker itself is visual only.
 * A count of zero or less shows no marker.
 */
export type RailBadge =
  { kind: 'dot'; description: string } | { kind: 'count'; value: number; description: string }

/** One of the organization's entries: a page, a link out or a panel. */
export interface RailEntry {
  key: string
  href: string
  icon: LucideIcon
  label: string
  badge?: RailBadge
  external?: boolean
}

export function visibleBadge(badge: RailBadge | undefined): RailBadge | undefined {
  if (badge?.kind === 'count' && badge.value <= 0) return undefined
  return badge
}

export function RailBadgeMark({ badge }: { badge: RailBadge }) {
  if (badge.kind === 'dot') {
    return (
      <span
        aria-hidden="true"
        className="absolute -right-[3px] -top-0.5 size-[7px] rounded-full bg-primary ring-2 ring-sidebar"
      />
    )
  }
  const text = badge.value > 99 ? '99+' : String(badge.value)
  return (
    <span
      aria-hidden="true"
      className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-2xs font-semibold text-background ring-2 ring-sidebar"
    >
      {text}
    </span>
  )
}

interface RailAccountButtonProps extends ComponentProps<'button'> {
  user: { name?: string | null; email?: string | null; image?: string | null }
}

/**
 * The account avatar at the bottom of the side menu. Spreads extra props and
 * the ref onto the button so a menu can use it as its trigger.
 */
export function RailAccountButton({ user, className, ...props }: RailAccountButtonProps) {
  return (
    <button
      type="button"
      aria-label="Your account"
      className={cn('shrink-0 cursor-pointer rounded-full', className)}
      {...props}
    >
      <Avatar
        name={user.name}
        email={user.email}
        src={user.image}
        className="font-semibold text-foreground"
      />
    </button>
  )
}
