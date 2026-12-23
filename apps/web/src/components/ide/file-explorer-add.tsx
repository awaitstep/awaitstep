import { ChevronDown, Plus } from 'lucide-react'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { isMacPlatform } from '../../lib/platform'
import { CLOUDFLARE_BINDINGS_PATH } from '../../lib/ide/bindings-template'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { NewMenuItems, type NewMenuItemsProps } from './new-menu-items'

/** New file, under the project's own files, with the other things to add beside it. */
export function AddFileRow(props: NewMenuItemsProps) {
  const { limitReason, existing, onNewFile } = props
  const hint = formatShortcut(IDE_SHORTCUTS.newFile, isMacPlatform())
  const disabled = limitReason !== null
  const menuDisabled = disabled && !existing.includes(CLOUDFLARE_BINDINGS_PATH)

  // Radix would hand focus back to the button after the menu unmounts,
  // blurring the name row it just opened.
  function handleMenuCloseAutoFocus(event: Event) {
    event.preventDefault()
  }

  return (
    <div className="mb-1 flex gap-1.5 border-b border-border p-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onNewFile}
        disabled={disabled}
        title={limitReason ?? `New file (${hint})`}
        className="min-w-0 flex-1 border-dashed"
      >
        <Plus />
        New file
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={menuDisabled}
            title="Folder, handlers and config files"
            className="border-dashed px-2"
          >
            More
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-[200px]"
          onCloseAutoFocus={handleMenuCloseAutoFocus}
        >
          <NewMenuItems {...props} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
