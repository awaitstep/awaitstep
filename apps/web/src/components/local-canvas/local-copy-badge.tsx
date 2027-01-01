import { Badge } from '../ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'

/** Says in the bar that the page shows the files on this computer. */
export function LocalCopyBadge() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" tabIndex={0}>
          Local copy
        </Badge>
      </TooltipTrigger>
      <TooltipContent>Changes stay on this computer until you push</TooltipContent>
    </Tooltip>
  )
}
