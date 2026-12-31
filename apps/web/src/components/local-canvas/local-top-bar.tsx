import { ArrowLeft, Maximize2 } from 'lucide-react'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { LocalLogo } from './local-logo'

interface LocalTopBarProps {
  name: string
  path: string
  /** Missing when there is one workflow to show: nothing to go back to. */
  onBack?: () => void
  onFullScreen: () => void
}

/** The one bar above the local canvas: which workflow this is, and that it is the local copy. */
export function LocalTopBar({ name, path, onBack, onFullScreen }: LocalTopBarProps) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="All workflows"
          title="All workflows"
          className="size-8"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Button>
      ) : (
        <LocalLogo />
      )}
      <h1 className="min-w-0 truncate text-sm font-semibold text-foreground">{name || path}</h1>
      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
        {path}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="outline" tabIndex={0}>
            Local copy
          </Badge>
        </TooltipTrigger>
        <TooltipContent>Changes stay on this computer until you push</TooltipContent>
      </Tooltip>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onFullScreen}
        aria-label="Full screen"
        title="Full screen"
        className="size-8"
      >
        <Maximize2 className="size-4" aria-hidden="true" />
      </Button>
    </header>
  )
}
