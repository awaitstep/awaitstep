import { useIdeLayoutStore, SIDE_BAR_TABS, type SideBarTab } from '../../stores/ide-layout-store'
import { useIdeSearchStore } from '../../stores/ide-search-store'
import { cn } from '../../lib/utils'

const LABELS: Record<SideBarTab, string> = { steps: 'Steps', explorer: 'Files', search: 'Search' }

export function sideBarTabId(tab: SideBarTab): string {
  return `sidebar-tab-${tab}`
}

export function sideBarPanelId(tab: SideBarTab): string {
  return `sidebar-panel-${tab}`
}

/** The switch between the side bar's views. Arrows move between tabs; picking Search goes to its box. */
export function SideBarTabs() {
  const tab = useIdeLayoutStore((s) => s.sideBarTab)

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    // The tabs wrap: right from the last is the first.
    const step = event.key === 'ArrowRight' ? 1 : -1
    const index = SIDE_BAR_TABS.indexOf(tab)
    const next = SIDE_BAR_TABS[(index + step + SIDE_BAR_TABS.length) % SIDE_BAR_TABS.length]!
    useIdeLayoutStore.getState().setSideBarTab(next)
    document.getElementById(sideBarTabId(next))?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="Side bar"
      onKeyDown={handleKeyDown}
      className="flex h-full min-w-0 gap-4"
    >
      {SIDE_BAR_TABS.map((id) => (
        <SideBarTabButton key={id} id={id} selected={id === tab} />
      ))}
    </div>
  )
}

function SideBarTabButton({ id, selected }: { id: SideBarTab; selected: boolean }) {
  function handleClick() {
    useIdeLayoutStore.getState().setSideBarTab(id)
    if (id === 'search') useIdeSearchStore.getState().requestFocus()
  }

  return (
    <button
      type="button"
      role="tab"
      id={sideBarTabId(id)}
      aria-selected={selected}
      aria-controls={sideBarPanelId(id)}
      tabIndex={selected ? 0 : -1}
      onClick={handleClick}
      className={cn(
        'relative h-full text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {LABELS[id]}
      {selected && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-primary-ink" />}
    </button>
  )
}
