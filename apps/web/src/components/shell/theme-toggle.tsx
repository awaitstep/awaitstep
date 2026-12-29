import { Moon, Sun } from 'lucide-react'
import { withShortcutHint } from '../../lib/shortcuts/hints'
import { cn } from '../../lib/utils'
import { isMacPlatform } from '../../lib/platform'
import type { Theme } from '../../lib/theme'
import { railIconClass } from './rail-icons'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'

/**
 * The icon at the foot of the side menu that offers the other theme: a sun in
 * dark mode, a moon in light. A phone has it in the account menu.
 */
export function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const toLight = theme === 'dark'
  const Icon = toLight ? Sun : Moon
  const label = toLight ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onToggle}
            className={cn(railIconClass, 'max-w-10 flex-1')}
            aria-label={label}
            aria-keyshortcuts="Alt+Shift+L"
          >
            <Icon size={17} aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">
          {withShortcutHint(label, 'theme', isMacPlatform())}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
