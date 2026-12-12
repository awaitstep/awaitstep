import type { ReactNode } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { editorPopupOpen } from '../../lib/monaco/editor-popup'
import { cn } from '../../lib/utils'
import { Button } from './button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog'

interface EnlargedEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Read out when it opens: what is being edited. */
  label: string
  description: string
  children: ReactNode
}

/**
 * A code editor filling the screen, over whatever opened it: a bar
 * (`EnlargedEditorBar`) and the editor below it.
 */
export function EnlargedEditorDialog({
  open,
  onOpenChange,
  label,
  description,
  children,
}: EnlargedEditorDialogProps) {
  // Esc that closes the editor's suggestions is the editor's, not the dialog's.
  function handleEscape(event: KeyboardEvent) {
    if (editorPopupOpen(event.target)) event.preventDefault()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        layout="sectioned"
        onEscapeKeyDown={handleEscape}
        className="h-[calc(100dvh-3rem)] w-[min(1100px,calc(100vw-3rem))] max-w-none"
      >
        <DialogTitle className="sr-only">{label}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <div className="flex h-full min-h-0 flex-col">{children}</div>
      </DialogContent>
    </Dialog>
  )
}

interface EnlargedEditorBarProps {
  title: string
  /** Muted beside the title: what part of it this is (Code, a field's name). */
  detail?: string
  /** A file path, in mono after the detail. */
  path?: string
  /** At the right, before the collapse button: the language and its settings. */
  meta?: string
  collapseLabel: string
  onCollapse: () => void
}

/** The enlarged editor's bar: what it edits, and the way back. */
export function EnlargedEditorBar({
  title,
  detail,
  path,
  meta,
  collapseLabel,
  onCollapse,
}: EnlargedEditorBarProps) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border py-2.5 pl-4 pr-2">
      <span className="truncate text-sm font-semibold text-foreground">{title}</span>
      {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
      {path && (
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground/70">{path}</span>
      )}
      <span className="flex-1" />
      {meta && <span className="min-w-0 truncate text-xs text-muted-foreground/70">{meta}</span>}
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={collapseLabel}
        // Open larger moved focus here; it goes back there once this closes.
        autoFocus
        onClick={onCollapse}
      >
        <Minimize2 className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  )
}

interface OpenLargerButtonProps {
  onClick: () => void
  autoFocus?: boolean
  className?: string
}

/** The corner button over a small editor that opens it larger. */
export function OpenLargerButton({ onClick, autoFocus, className }: OpenLargerButtonProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label="Open larger"
      autoFocus={autoFocus}
      onClick={onClick}
      className={cn('absolute right-1.5 top-1.5 z-10 size-7 bg-card', className)}
    >
      <Maximize2 className="size-3.5" aria-hidden="true" />
    </Button>
  )
}
