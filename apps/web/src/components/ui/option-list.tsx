import type { ReactNode } from 'react'
import { Command } from 'cmdk'
import { cn } from '../../lib/utils'

interface OptionListProps {
  /** Names the list for screen readers. */
  label: string
  /** The search box, buttons beside it, and the `OptionItems`. */
  children: ReactNode
  className?: string
}

/**
 * A list to pick one row from, for rows richer than `SearchableSelect`'s
 * (icons, notes, indented children, rows that can't be picked). Arrow keys
 * move through the rows from anywhere inside it, the search box included;
 * the caller filters the rows itself.
 */
export function OptionList({ label, children, className }: OptionListProps) {
  return (
    <Command label={label} shouldFilter={false} loop className={cn('flex flex-col', className)}>
      {children}
    </Command>
  )
}

export function OptionItems({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Command.List className={cn('min-h-0 overflow-y-auto p-1.5', className)}>
      {children}
    </Command.List>
  )
}

interface OptionItemProps {
  /** Unique within the list. */
  value: string
  onSelect: () => void
  /** The row that is chosen now. */
  picked?: boolean
  /** Shows, but can't be picked. */
  disabled?: boolean
  /** Said on hover, e.g. why it can't be picked. */
  title?: string
  className?: string
  children: ReactNode
}

export function OptionItem({
  value,
  onSelect,
  picked = false,
  disabled = false,
  title,
  className,
  children,
}: OptionItemProps) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      disabled={disabled}
      title={title}
      aria-current={picked ? 'true' : undefined}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md text-left outline-none',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer data-[selected=true]:bg-muted',
        picked && 'bg-primary/5',
        className,
      )}
    >
      {children}
    </Command.Item>
  )
}
