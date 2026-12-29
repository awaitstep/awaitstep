import { X } from 'lucide-react'
import type { AssistantCodeLines } from '@awaitstep/ir'
import { pieceLabel } from '../../lib/assistant/code-pieces'
import { cn } from '../../lib/utils'

interface CodeTagsProps<T extends AssistantCodeLines> {
  pieces: readonly T[]
  /** Absent once the message was sent. */
  onRemove?: (piece: T) => void
  className?: string
}

/** The code a message goes with, by file and lines. */
export function CodeTags<T extends AssistantCodeLines>({
  pieces,
  onRemove,
  className,
}: CodeTagsProps<T>) {
  if (pieces.length === 0) return null
  return (
    <ul className={cn('flex flex-wrap gap-1.5', className)}>
      {pieces.map((piece) => (
        <CodeTag key={`${piece.path}:${pieceLabel(piece)}`} piece={piece} onRemove={onRemove} />
      ))}
    </ul>
  )
}

function CodeTag<T extends AssistantCodeLines>({
  piece,
  onRemove,
}: {
  piece: T
  onRemove?: (piece: T) => void
}) {
  const label = pieceLabel(piece)

  function handleRemove() {
    onRemove?.(piece)
  }

  return (
    <li className="flex h-6 min-w-0 max-w-full items-center gap-1 rounded-md border border-border bg-muted px-2 text-xs text-foreground">
      <span className="truncate" title={label}>
        {label}
      </span>
      {onRemove && (
        <button
          type="button"
          onClick={handleRemove}
          aria-label={`Remove ${label}`}
          title="Remove"
          className="-mr-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      )}
    </li>
  )
}
