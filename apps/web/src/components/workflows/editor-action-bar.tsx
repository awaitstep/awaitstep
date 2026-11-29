import { useId, type ReactNode, type RefObject } from 'react'
import { Loader2, Save } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { TopBarMenu, type TopBarMenuItem, type TopBarStatusEntry } from './top-bar-menu'
import type { TopBarSave, TopBarToggle } from './unified-top-bar'

interface ActionBarButtonProps {
  /** The accessible name; also the tooltip unless `tooltip` says more. */
  label: string
  tooltip?: string
  children: ReactNode
  onClick: () => void
  /**
   * Refused, but kept focusable and hoverable so its tooltip can say why: the
   * `disabled` attribute would hide both from mouse and keyboard users.
   */
  off?: boolean
  pressed?: boolean
  busy?: boolean
}

/** One icon in the floating bar, named by a tooltip that shows on hover and focus. */
export function ActionBarButton({
  label,
  tooltip,
  children,
  onClick,
  off,
  pressed,
  busy,
}: ActionBarButtonProps) {
  const reasonId = useId()
  const tip = tooltip ?? label

  function handleClick() {
    if (!off) onClick()
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleClick}
          aria-label={label}
          aria-pressed={pressed}
          aria-busy={busy || undefined}
          aria-disabled={off || undefined}
          aria-describedby={off ? reasonId : undefined}
          className={cn(
            'relative h-8 w-8 shrink-0 rounded-full',
            off
              ? 'cursor-not-allowed text-muted-foreground/50 hover:bg-transparent hover:text-muted-foreground/50'
              : pressed
                ? 'bg-muted/70 text-foreground'
                : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{tip}</TooltipContent>
      {off && (
        <span id={reasonId} className="sr-only">
          {tip}
        </span>
      )}
    </Tooltip>
  )
}

interface EditorActionBarProps {
  toggles: TopBarToggle[]
  /** The canvas's undo and redo. */
  history?: ReactNode
  save: TopBarSave
  menu: TopBarMenuItem[][]
  /** Badges the top bar has no room for, listed at the top of ⋮. */
  status: TopBarStatusEntry[]
  /** The top bar, measured as ⋮ opens to know which badges it has moved in. */
  barRef: RefObject<HTMLElement | null>
  onFollow: (href: string) => void
}

/**
 * The editing actions both surfaces float at the bottom centre of the canvas
 * or editor: the toggles (Test run), the canvas's history, Save, and ⋮.
 */
export function EditorActionBar({
  toggles,
  history,
  save,
  menu,
  status,
  barRef,
  onFollow,
}: EditorActionBarProps) {
  return (
    <TooltipProvider delayDuration={150}>
      <div
        role="toolbar"
        aria-label="Editor actions"
        className="flex items-center gap-0.5 rounded-full border border-border bg-card/95 p-1 shadow-lg backdrop-blur-sm"
      >
        {toggles.map((toggle) => (
          <ToggleButton key={toggle.id} toggle={toggle} />
        ))}
        {history && (
          <>
            <Divider />
            {history}
          </>
        )}
        <Divider />
        <SaveButton save={save} />
        <div data-zone="menu" className="shrink-0">
          <TopBarMenu groups={menu} status={status} barRef={barRef} onFollow={onFollow} />
        </div>
      </div>
    </TooltipProvider>
  )
}

function Divider() {
  return <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
}

function ToggleButton({ toggle }: { toggle: TopBarToggle }) {
  const Icon = toggle.icon
  return (
    <ActionBarButton
      label={toggle.label}
      tooltip={toggle.title}
      onClick={toggle.onClick}
      off={toggle.disabled}
      pressed={toggle.pressed}
    >
      <Icon className="h-4 w-4" />
    </ActionBarButton>
  )
}

function SaveButton({ save }: { save: TopBarSave }) {
  // Saving is also the moment Save is refused: its own word says so, once.
  const off = save.disabled || save.saving
  const unsaved = save.count !== undefined && save.count > 0
  return (
    <ActionBarButton
      label={unsaved ? `${save.label} (${save.count})` : save.label}
      tooltip={save.saving ? 'Saving…' : save.title}
      onClick={save.onClick}
      off={off}
      busy={save.saving}
    >
      {save.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
      {unsaved && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-status-warning px-1 text-2xs font-medium tabular-nums text-background">
          {save.count}
        </span>
      )}
    </ActionBarButton>
  )
}
