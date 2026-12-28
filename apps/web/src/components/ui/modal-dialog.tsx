import type { DragEvent, ReactElement, ReactNode } from 'react'
import { Dialog, DialogContent, DialogTrigger } from './dialog'
import { OverlayBody, OverlayFooter, OverlayHeader } from './overlay-parts'
import { hasContent } from './has-content'

export interface OverlayProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /**
   * The button that opens it. Pass it here rather than beside the overlay so
   * focus returns to it on close.
   */
  trigger?: ReactElement
  /** Tile, icon or avatar before the title. */
  leading?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Left of the footer actions: a hint, or a destructive text action. */
  footerStart?: ReactNode
  /** Right-aligned footer buttons, primary last. */
  actions: ReactNode
  children: ReactNode
  contentClassName?: string
  size?: 'sm' | 'md' | 'lg'
}
interface ModalDialogProps extends Omit<OverlayProps, 'size'> {
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /**
   * For a dialog that takes dropped files: a file dropped anywhere on it but
   * its drop targets is ignored, not opened by the browser in place of the app.
   */
  catchFileDrops?: boolean
  /** Where focus goes once it has closed; call `preventDefault` to take over from the default return to the trigger. */
  onCloseAutoFocus?: (event: Event) => void
}

function ignoreDrop(event: DragEvent) {
  event.preventDefault()
}

/**
 * Centred dialog with the dashboard's anatomy: header (leading tile, title,
 * description, Close), a body that scrolls, and a footer band of actions.
 */
export function ModalDialog({
  open,
  onOpenChange,
  trigger,
  leading,
  title,
  description,
  footerStart,
  actions,
  size = 'lg',
  catchFileDrops = false,
  onCloseAutoFocus,
  children,
}: ModalDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        layout="sectioned"
        size={size}
        onCloseAutoFocus={onCloseAutoFocus}
        {...(hasContent(description) ? {} : { 'aria-describedby': undefined })}
        {...(catchFileDrops && { onDragOver: ignoreDrop, onDrop: ignoreDrop })}
      >
        <OverlayHeader leading={leading} title={title} description={description} />
        <OverlayBody>{children}</OverlayBody>
        <OverlayFooter start={footerStart}>{actions}</OverlayFooter>
      </DialogContent>
    </Dialog>
  )
}
