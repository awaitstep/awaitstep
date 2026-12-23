import type { ComponentProps, ReactNode } from 'react'
import { ChevronsUpDown } from 'lucide-react'
import { cn } from '../../lib/utils'
import { scopeTileColourClass, type WorkspaceColour } from '../ui/workspace-colour'
import { hasContent } from '../ui/has-content'

interface ContextPanelProps {
  /** Names the panel's navigation landmark, "Organization" or "Project". */
  label: string
  /** A 64px row above the header, level with the top bar: the organization. */
  top?: ReactNode
  /** The 64px header row: a `PanelScopeButton`. */
  header?: ReactNode
  /** Pinned to the bottom above a divider: the icons and the avatar. */
  footer?: ReactNode
  children: ReactNode
}

/**
 * The dashboard's side menu: the organization's, a project's or a workspace's,
 * composed of the parts in this file and `PanelSection` / `PanelItem`.
 */
export function ContextPanel({ label, top, header, footer, children }: ContextPanelProps) {
  return (
    <nav
      aria-label={label}
      className="flex h-full w-[232px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar"
    >
      {hasContent(top) && (
        <div className="flex h-16 shrink-0 items-center gap-2 border-b border-sidebar-border px-2.5">
          {top}
        </div>
      )}
      {hasContent(header) && (
        <div className="flex h-16 shrink-0 items-center border-b border-sidebar-border">
          {header}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">{children}</div>
      {hasContent(footer) && (
        <div className="flex shrink-0 flex-col gap-1 border-t border-sidebar-border p-2.5">
          {footer}
        </div>
      )}
    </nav>
  )
}

export interface ScopeTile {
  initial: string
  /** Workspaces carry their swatch; projects use a neutral tile. */
  colour?: WorkspaceColour
}

type PanelScopeButtonProps = ComponentProps<'button'> & {
  /** What the scope is: "Project" or "Workspace". */
  scope: string
  name: string
  tile: ScopeTile
  /** `header` fills the panel's top row; `card` is the boxed workspace switcher. */
  variant: 'header' | 'card'
}

const SCOPE_BUTTON_VARIANT = {
  header: {
    button: 'h-full w-full px-3.5 hover:bg-sidebar-accent/60',
    tile: 'size-7 text-2xs',
    name: 'font-semibold',
  },
  card: {
    button:
      'mx-2.5 mb-3 mt-3 rounded-lg border border-sidebar-border bg-sidebar-accent px-2.5 py-2 hover:bg-sidebar-accent/80',
    tile: 'size-[22px] text-2xs',
    name: 'font-medium',
  },
} as const

/**
 * Shows the current project or workspace and opens its switcher. Spreads extra
 * props and the ref onto the button so a popover can use it as its trigger.
 */
export function PanelScopeButton({
  scope,
  name,
  tile,
  variant,
  className,
  ...props
}: PanelScopeButtonProps) {
  const classes = SCOPE_BUTTON_VARIANT[variant]
  return (
    <button
      type="button"
      aria-label={`${scope}: ${name}. Switch ${scope.toLowerCase()}`}
      className={cn(
        'flex cursor-pointer items-center gap-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        classes.button,
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex shrink-0 items-center justify-center rounded-md font-semibold',
          classes.tile,
          scopeTileColourClass(tile.colour),
        )}
      >
        {tile.initial}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-2xs text-sidebar-muted">{scope}</span>
        <span className={cn('truncate text-sm text-sidebar-foreground', classes.name)}>{name}</span>
      </span>
      <ChevronsUpDown size={14} aria-hidden="true" className="shrink-0 text-sidebar-muted" />
    </button>
  )
}
