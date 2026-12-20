import { useId, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { CARD_CLASS, cardTone } from './choice-card'
import { hasContent } from './has-content'

interface FileCardProps {
  title: string
  description?: ReactNode
  /** An icon tile before the title. Decorative. */
  leading?: ReactNode
  /** As `<input accept>`: what the picker offers. A dropped file is passed on as it is. */
  accept?: string
  /** The file picked on this card, shown in place of the description. */
  file: File | null
  /** The files picked or dropped: one from the picker, any number from a drop. */
  onFiles: (files: File[]) => void
  /** Shown under the card and read with it. */
  error?: ReactNode
  /** Marked as refused, its message drawn by the group around it (`FieldGroup`'s `error`). */
  invalid?: boolean
  /** Neither picks nor drops, e.g. while the picked file is being sent. */
  disabled?: boolean
  /**
   * `row` (default) sits beside other cards; `stacked` is a single, larger drop
   * area with the icon over centred text.
   */
  layout?: 'row' | 'stacked'
}

const LAYOUT_CLASS = {
  row: 'items-center',
  stacked: 'flex-col items-center justify-center px-6 py-10 text-center',
} as const

/**
 * A card that is a file input: clicking it (or Enter / Space) opens the
 * picker, and a file dropped on it is taken the same way. Drawn as the radio
 * and checkbox cards are, picked once it holds a file.
 */
export function FileCard({
  title,
  description,
  leading,
  accept,
  file,
  onFiles,
  error,
  invalid = false,
  disabled = false,
  layout = 'row',
}: FileCardProps) {
  const id = useId()
  const [dragging, setDragging] = useState(false)
  const hasError = hasContent(error)
  const marked = hasError || invalid
  const describedBy = hasError ? `${id}-detail ${id}-error` : `${id}-detail`

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? [])
    // Cleared so the same file can be picked again after a refusal.
    event.target.value = ''
    if (picked.length > 0) onFiles(picked)
  }

  // Only a drag that carries files is a drop target; text or a link is not.
  function handleDragOver(event: DragEvent<HTMLLabelElement>) {
    if (disabled || !event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }

  // Moving onto the card's own title or icon is not leaving it.
  function handleDragLeave(event: DragEvent<HTMLLabelElement>) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return
    }
    setDragging(false)
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault()
    setDragging(false)
    if (disabled) return
    const dropped = Array.from(event.dataTransfer.files)
    if (dropped.length > 0) onFiles(dropped)
  }

  const detail = file ? (
    <span className="block truncate text-foreground" title={file.name}>
      {file.name}
    </span>
  ) : (
    description
  )

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          CARD_CLASS,
          cardTone(file !== null || dragging),
          'min-w-0 flex-1',
          LAYOUT_CLASS[layout],
          marked && 'border-status-error',
          disabled && 'cursor-not-allowed opacity-60',
        )}
      >
        <input
          type="file"
          accept={accept}
          onChange={handleChange}
          disabled={disabled}
          aria-labelledby={`${id}-title`}
          aria-describedby={describedBy}
          aria-invalid={marked || undefined}
          className="sr-only"
        />
        {leading}
        <span className="flex w-full min-w-0 flex-1 flex-col gap-0.5">
          <span id={`${id}-title`} className="text-sm font-medium text-foreground">
            {title}
          </span>
          <span id={`${id}-detail`} className="min-w-0 text-2xs text-muted-foreground">
            {detail}
          </span>
        </span>
      </label>
      {hasError && (
        <p id={`${id}-error`} role="alert" className="text-2xs text-status-error">
          {error}
        </p>
      )}
    </div>
  )
}
