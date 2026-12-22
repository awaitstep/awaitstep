import type { ReactNode } from 'react'
import { Trash2, X } from 'lucide-react'
import { Button } from '../../ui/button'
import {
  SegmentedTab,
  SegmentedTabList,
  SegmentedTabPanel,
  SegmentedTabs,
} from '../../ui/segmented-tabs'
import { cn } from '../../../lib/utils'

/** The floating card a node's settings open in, on the canvas and in Code. */
export const SETTINGS_CARD_CLASS =
  'max-h-[min(624px,var(--radix-popover-content-available-height))] w-96 max-w-[calc(100vw-2rem)] overflow-visible rounded-xl shadow-2xl'

export interface FrameTab {
  id: string
  label: string
  /** A field in this tab has a problem: the tab gets a red dot. */
  problem: boolean
  /** Not open yet: what the node calls has to be chosen first. */
  disabled?: boolean
}

interface SettingsFrameProps {
  /** The header's title: the node's name field, or a fixed name. */
  title: ReactNode
  /** Delete in the header; left out where the node is removed elsewhere (Code). */
  onDelete?: () => void
  deleteLabel?: string
  deleteDisabled?: boolean
  onClose: () => void
  tabs: readonly FrameTab[]
  activeTab: string | null
  onTabChange: (tab: string) => void
  /** Above the tabs: a notice about the node itself (an unavailable custom node). */
  notice?: ReactNode
  /** The node's problems: the footer says how many, or "No problems". */
  problems: readonly string[]
  /** At the footer's end: a custom node's version and where to change it. */
  footerEnd?: ReactNode
  /** The open tab's content. */
  children: ReactNode
}

/**
 * A node's settings (boards 48g–48l): its name, Delete and Close; the tabs
 * its definition lists, a red dot on any holding a problem; the open tab;
 * and a footer saying whether anything needs fixing. One tab shows no bar.
 */
export function SettingsFrame({
  title,
  onDelete,
  deleteLabel = 'Delete node',
  deleteDisabled,
  onClose,
  tabs,
  activeTab,
  onTabChange,
  notice,
  problems,
  footerEnd,
  children,
}: SettingsFrameProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border py-2.5 pl-4 pr-2">
        <div className="min-w-0 flex-1">{title}</div>
        {onDelete && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
            aria-label={deleteLabel}
            disabled={deleteDisabled}
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Close"
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-none">
        {notice && <div className="px-4 pt-3.5">{notice}</div>}
        {activeTab !== null && (
          <SegmentedTabs value={activeTab} onValueChange={onTabChange} className="flex flex-col">
            {tabs.length > 1 && (
              <div className="px-4 pt-3.5">
                <SegmentedTabList aria-label="Settings" className="max-w-full flex-wrap">
                  {tabs.map((tab) => (
                    <SegmentedTab key={tab.id} value={tab.id} disabled={tab.disabled}>
                      {tab.label}
                      {tab.problem && (
                        <span
                          role="img"
                          aria-label="Has a problem"
                          className="size-1.5 rounded-full bg-status-error"
                        />
                      )}
                    </SegmentedTab>
                  ))}
                </SegmentedTabList>
              </div>
            )}
            <SegmentedTabPanel value={activeTab} className="flex flex-col gap-4 px-4 pb-5 pt-4">
              {children}
            </SegmentedTabPanel>
          </SegmentedTabs>
        )}
        {activeTab === null && <div className="flex flex-col gap-4 px-4 pb-5 pt-4">{children}</div>}
      </div>

      <div className="flex min-h-[38px] shrink-0 items-center gap-2 border-t border-border px-4 text-xs">
        <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              problems.length > 0 ? 'bg-status-error' : 'bg-status-success',
            )}
          />
          <span className="truncate" role="status">
            {problemsLine(problems)}
          </span>
        </span>
        {footerEnd && <span className="ml-auto flex shrink-0 items-center gap-2">{footerEnd}</span>}
      </div>
    </div>
  )
}

function problemsLine(problems: readonly string[]): string {
  if (problems.length === 0) return 'No problems'
  if (problems.length === 1) return problems[0]!
  return `${problems.length} problems: ${problems[0]}`
}
