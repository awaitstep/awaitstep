import { Moon, Sun } from 'lucide-react'
import { withShortcutHint } from '../../lib/shortcuts/hints'
import { isMacPlatform } from '../../lib/platform'
import type { Theme } from '../../lib/theme'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'

/**
 * The button floating at the bottom right that offers the other theme: a sun in
 * dark mode, a moon in light. Not on a phone, where the account menu has it.
 */
export function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const toLight = theme === 'dark'
  const Icon = toLight ? Sun : Moon
  const label = toLight ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            onClick={onToggle}
            className="fixed bottom-4 right-4 z-30 hidden size-10 rounded-sm bg-card text-muted-foreground shadow-lg md:inline-flex"
            aria-label={label}
            aria-keyshortcuts="Alt+Shift+L"
          >
            <Icon className="size-4" aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="left">
          {withShortcutHint(label, 'theme', isMacPlatform())}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
