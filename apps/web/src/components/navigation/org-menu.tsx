import { useRef, type MouseEvent } from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'
import type { SwitcherOrg } from '@awaitstep/ir'
import { cn } from '../../lib/utils'
import { useHoverMenu } from '../../hooks/use-hover-menu'
import { useSwitcherOrgs } from '../../data/dashboard/pickers'
import { useMayCreateOrg } from '../../extensions/sessions'
import { OrgMark } from '../shell/org-mark'
import { RailLinks } from '../shell/rail-icons'
import { PanelItem, PanelSection, panelRowClass } from '../shell/panel-item'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import type { RailModel } from './nav-model'
import { orgDetail } from './switcher-details'
import { useOrgActions } from './use-org-actions'

// The side menu's rows in the page's colours, as every other menu is: the side
// menu itself stays dark in light mode.
const pageColours =
  '[--sidebar-accent:var(--accent)] [--sidebar-border:var(--border)] [--sidebar-foreground:var(--foreground)] [--sidebar-muted:var(--muted-foreground)]'

interface OrgMenuProps {
  org: { slug: string; name: string; initial: string; logo: string | null }
  /** The organization's own menu. Omitted where the side menu already shows it. */
  menuEntries?: RailModel
}

/**
 * The organization at the top of the side menu: rest on it, or press it, for its
 * own menu (inside a project, where it is hidden) and the other organizations.
 */
export function OrgMenu({ org, menuEntries }: OrgMenuProps) {
  const menu = useHoverMenu()
  const contentRef = useRef<HTMLDivElement>(null)
  // Asked for when the menu opens: the panel shows its button on every page.
  const orgs = useSwitcherOrgs({ enabled: menu.open })
  const canCreate = useMayCreateOrg()
  const { openOrg, newOrg } = useOrgActions(org.slug)

  // Opened by hover, the menu leaves the focus where it was.
  function handleAutoFocus(event: Event) {
    if (!menu.pressed) event.preventDefault()
  }

  function handlePress(event: MouseEvent<HTMLButtonElement>) {
    const closing = menu.open && menu.pressed
    menu.onPress(event)
    if (closing) event.currentTarget.focus()
    else contentRef.current?.focus()
  }

  function handleOpenOrg(slug: string) {
    menu.close()
    openOrg(slug)
  }

  function handleNewOrg() {
    menu.close()
    newOrg()
  }

  return (
    <Popover open={menu.open} onOpenChange={menu.onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${org.name}, organization menu`}
          onClick={handlePress}
          {...menu.hoverProps}
          className={cn(
            'flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg pl-1.5 pr-2 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
            menu.open && 'bg-sidebar-accent',
          )}
        >
          <OrgTile
            initial={org.initial}
            logo={org.logo}
            className="bg-primary text-primary-foreground"
          />

          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-sidebar-foreground">
            {org.name}
          </span>
          <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-sidebar-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        align="start"
        sideOffset={6}
        aria-label={`${org.name} menu`}
        onOpenAutoFocus={handleAutoFocus}
        onCloseAutoFocus={handleAutoFocus}
        {...menu.hoverProps}
        className={cn('w-80 max-w-[calc(100vw-2rem)]', pageColours)}
      >
        <div className="min-h-0 overflow-y-auto pb-1.5">
          {menuEntries && (
            <div className="border-b border-sidebar-border pb-1.5">
              <PanelSection title={org.name}>
                {menuEntries.primary.map(({ key, badge: _badge, ...item }) => (
                  <PanelItem key={key} {...item} onSelect={menu.close} />
                ))}
              </PanelSection>
              <div className="pt-1">
                <RailLinks entries={menuEntries.secondary} onSelect={menu.close} />
              </div>
            </div>
          )}
          <PanelSection title="Organizations">
            {orgs.isPending && <p className="px-2.5 pb-2 text-xs text-sidebar-muted">Loading…</p>}
            {orgs.isError && (
              <p role="alert" className="px-2.5 pb-2 text-xs text-sidebar-muted">
                Couldn’t load your organizations.
              </p>
            )}
            {(orgs.data ?? []).map((item) => (
              <OrgRow
                key={item.slug}
                org={item}
                current={item.slug === org.slug}
                onOpen={handleOpenOrg}
              />
            ))}
          </PanelSection>
        </div>
        {canCreate && (
          <div className="shrink-0 border-t border-sidebar-border p-2.5">
            <button
              type="button"
              onClick={handleNewOrg}
              className={cn(panelRowClass(), 'cursor-pointer text-primary-ink')}
            >
              <Plus size={16} aria-hidden="true" className="shrink-0" />
              New organization
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

function OrgTile({
  initial,
  logo,
  className,
}: {
  initial: string
  logo?: string | null
  className: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md text-2xs font-semibold',
        className,
      )}
    >
      <OrgMark initial={initial} logo={logo} />
    </span>
  )
}

function OrgRow({
  org,
  current,
  onOpen,
}: {
  org: SwitcherOrg & { initial: string }
  current: boolean
  onOpen: (slug: string) => void
}) {
  function handleClick() {
    onOpen(org.slug)
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-current={current ? 'true' : undefined}
      className={cn(panelRowClass(), 'h-12 cursor-pointer text-left')}
    >
      <OrgTile initial={org.initial} className="bg-sidebar-accent text-sidebar-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sidebar-foreground">{org.name}</span>
        <span className="truncate text-2xs font-normal text-sidebar-muted">{orgDetail(org)}</span>
      </span>
      {current && <Check aria-hidden="true" className="size-4 shrink-0 text-primary-ink" />}
    </button>
  )
}
