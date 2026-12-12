import { Settings } from 'lucide-react'
import { useInspectorToggle } from '../../hooks/use-inspector-toggle'
import { focusNodeSettings } from '../../lib/canvas/node-settings-anchor'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'

/**
 * The selected node's Settings button (48m): it shows and hides the node's
 * settings, which stay closed until asked for again once closed.
 */
export function NodeSettingsButton() {
  const { visible, toggle } = useInspectorToggle()

  // The node's own click would toggle them too: this click is the button's alone.
  function handleClick(event: React.MouseEvent) {
    event.stopPropagation()
    toggle()
    if (!visible) focusNodeSettings()
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Settings"
      aria-expanded={visible}
      data-node-settings-button=""
      onClick={handleClick}
      className={cn(
        'nodrag nopan size-7 shrink-0 rounded-[7px]',
        visible ? 'bg-muted text-foreground' : 'text-muted-foreground',
      )}
    >
      <Settings className="size-3.5" aria-hidden="true" />
    </Button>
  )
}
