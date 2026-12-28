import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { ShellLink } from '../ui/shell-link'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { PanelItem, PanelSection } from './panel-item'
import { RailBadgeMark, visibleBadge, type RailEntry } from './rail-item'

export const railIconClass =
  'flex h-9 w-full cursor-pointer items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary'

interface RailEntriesProps {
  entries: RailEntry[]
  activeKey?: string
}

/** The entries kept as links with their names; the rest are icons. */
const LINK_KEYS = ['playground', 'docs']

/** Playground and Docs, as links under the organization's pages. */
export function RailLinks({
  entries,
  activeKey,
  onSelect,
}: RailEntriesProps & {
  /** Called when a link is followed, e.g. to close the menu it sits in. */
  onSelect?: () => void
}) {
  const links = entries.filter((entry) => LINK_KEYS.includes(entry.key))
  if (links.length === 0) return null
  return (
    <PanelSection>
      {links.map(({ key, badge: _badge, ...link }) => (
        <PanelItem key={key} {...link} active={key === activeKey} onSelect={onSelect} />
      ))}
    </PanelSection>
  )
}

/** What's new, Inbox and extensions' own entries as one row of icons, named by their tooltips, and `children` after them. */
export function RailIcons({
  entries,
  activeKey,
  children,
}: RailEntriesProps & { children?: ReactNode }) {
  const icons = entries.filter((entry) => !LINK_KEYS.includes(entry.key))
  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex min-w-0 flex-1 items-center">
        {icons.map((entry) => (
          <RailIconLink key={entry.key} entry={entry} active={entry.key === activeKey} />
        ))}
        {children}
      </div>
    </TooltipProvider>
  )
}

/** The wrapper carries the tooltip: the router's link takes no ref. */
function Named({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="flex min-w-0 max-w-10 flex-1">{children}</span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function RailIconLink({ entry, active }: { entry: RailEntry; active: boolean }) {
  const { href, icon: Icon, label, external } = entry
  const badge = visibleBadge(entry.badge)
  const isActive = active && !external
  const props = {
    href,
    'aria-label': badge ? `${label}, ${badge.description}` : label,
    'aria-current': isActive ? ('page' as const) : undefined,
    className: cn(railIconClass, isActive && 'bg-sidebar-accent text-sidebar-foreground'),
  }
  const content = (
    <span className="relative flex">
      <Icon size={17} aria-hidden="true" />
      {badge && <RailBadgeMark badge={badge} />}
    </span>
  )
  return (
    <Named label={label}>
      {external ? (
        <a {...props} target="_blank" rel="noopener noreferrer">
          {content}
        </a>
      ) : (
        <ShellLink {...props}>{content}</ShellLink>
      )}
    </Named>
  )
}
