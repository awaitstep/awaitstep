import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { hasContent } from '../ui/has-content'

interface AppShellProps {
  /** The side menu: a `ContextPanel`. */
  menu: ReactNode
  /** Below `md`: the `MobileHeader` that replaces the `TopBar`. */
  mobileHeader?: ReactNode
  /** Below `md`: the `MobileTabBar` that replaces the side menu. */
  tabBar?: ReactNode
  /**
   * Fixed over the page, such as the Assistant's button. Outside `main`: a container
   * query element holds fixed children in older browsers.
   */
  floating?: ReactNode
  /** The main column: a `TopBar` followed by the page. */
  children: ReactNode
}

/**
 * The dashboard frame: side menu and main column. The menu is sticky and
 * scrolls on its own. Below `md` it is hidden and the phone header and tab bar
 * take its place.
 */
export function AppShell({ menu, mobileHeader, tabBar, floating, children }: AppShellProps) {
  const hasTabBar = hasContent(tabBar)
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground md:flex-row">
      {hasContent(mobileHeader) && (
        <div className="sticky top-0 z-30 md:hidden">{mobileHeader}</div>
      )}
      <div className="sticky top-0 hidden h-svh shrink-0 md:flex">{menu}</div>
      <main
        className={cn(
          '@container flex min-w-0 flex-1 flex-col',
          hasTabBar && 'pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0',
        )}
      >
        {children}
      </main>
      {hasTabBar && <div className="md:hidden">{tabBar}</div>}
      {floating}
    </div>
  )
}
