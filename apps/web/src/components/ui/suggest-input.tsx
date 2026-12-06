import { useState, type ChangeEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Input } from './input'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './popover'

export interface Suggestion {
  value: string
  label: string
}

interface SuggestInputProps {
  /** Names the field and its list for screen readers. */
  label: string
  value: string
  onChange: (value: string) => void
  suggestions: Suggestion[]
  placeholder?: string
  className?: string
  inputClassName?: string
}

/**
 * A text field that also offers values to pick: type anything, or open the
 * list beside it and choose one. The list fills the field; nothing is locked.
 */
export function SuggestInput({
  label,
  value,
  onChange,
  suggestions,
  placeholder,
  className,
  inputClassName,
}: SuggestInputProps) {
  const [open, setOpen] = useState(false)

  function handleType(event: ChangeEvent<HTMLInputElement>) {
    onChange(event.target.value)
  }

  function handlePick(next: string) {
    onChange(next)
    setOpen(false)
  }

  // Up and down step through the rows, wrapping at either end.
  function handleListKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const rows = Array.from(event.currentTarget.querySelectorAll('button'))
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    const step = event.key === 'ArrowDown' ? 1 : -1
    rows[(at + step + rows.length) % rows.length]?.focus()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className={cn('relative', className)}>
          <Input
            aria-label={label}
            value={value}
            placeholder={placeholder}
            onChange={handleType}
            className={cn('pr-9', inputClassName)}
          />
          <PopoverTrigger
            type="button"
            aria-label={`${label}: choose a suggestion`}
            className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"
          >
            <ChevronDown className="h-4 w-4" />
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-[var(--radix-popover-trigger-width)] p-1"
      >
        <ul
          role="listbox"
          aria-label={label}
          className="flex flex-col overflow-y-auto"
          onKeyDown={handleListKeyDown}
        >
          {suggestions.map((suggestion) => (
            <SuggestionRow
              key={suggestion.value}
              suggestion={suggestion}
              selected={suggestion.value === value}
              onPick={handlePick}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

function SuggestionRow({
  suggestion,
  selected,
  onPick,
}: {
  suggestion: Suggestion
  selected: boolean
  onPick: (value: string) => void
}) {
  function handleClick() {
    onPick(suggestion.value)
  }
  // The pointer moves the focus, so one row is lit whether by mouse or keys.
  function handleMouseEnter(event: MouseEvent<HTMLButtonElement>) {
    event.currentTarget.focus()
  }
  return (
    <li role="option" aria-selected={selected}>
      <button
        type="button"
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-xs outline-none focus:bg-muted"
      >
        <Check className={cn('h-3.5 w-3.5 shrink-0', !selected && 'invisible')} />
        <span className="min-w-0 flex-1 truncate">{suggestion.label}</span>
        <span
          title={suggestion.value}
          className="ml-2 max-w-[5.5rem] shrink-0 truncate font-mono text-muted-foreground/70"
        >
          {suggestion.value}
        </span>
      </button>
    </li>
  )
}
