import { useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Command } from 'cmdk'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { cn } from '../../lib/utils'

export interface SearchableOption<T extends string> {
  value: T
  label: string
  /** Shown at the right of the row, e.g. how many nodes are in it. */
  count?: number
  /** A muted second line under the label. */
  detail?: string
}

interface SearchableSelectProps<T extends string> {
  /** Names the trigger and the list for screen readers, e.g. "Category". */
  label: string
  value: T
  onChange: (value: T) => void
  options: SearchableOption<T>[]
  /** The search box's placeholder, e.g. "Search categories". */
  searchPlaceholder: string
  /** Said when nothing matches what was typed. */
  emptyText?: string
  className?: string
  /** Told when the list opens or closes: a caller loads the options only once it opens. */
  onOpenChange?: (open: boolean) => void
  /** What the trigger shows for a value its options don't hold yet (they load on open). */
  valueLabel?: string
  /** Shown in the trigger while nothing is chosen. */
  placeholder?: string
  /** In a form, where `FormField` names it: the trigger fills the row and shows no label. */
  inForm?: boolean
  /** The trigger's id, for a `FormField` label. */
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

/** Matches the typed text anywhere in the option's label, ignoring case. */
function filterByLabel(_value: string, search: string, keywords?: string[]): number {
  const query = search.trim().toLowerCase()
  if (!query) return 1
  return keywords?.some((k) => k.toLowerCase().includes(query)) ? 1 : 0
}

/**
 * A select whose options can be searched: a 36 px trigger (it sits in toolbar
 * rows beside the search field and the selects) that opens a list with a
 * search box on top. For option lists too long for pills.
 */
export function SearchableSelect<T extends string>({
  label,
  value,
  onChange,
  options,
  searchPlaceholder,
  emptyText = 'Nothing matches.',
  className,
  onOpenChange,
  valueLabel,
  placeholder,
  inForm = false,
  id,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
}: SearchableSelectProps<T>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const current = options.find((o) => o.value === value)
  const shown = current?.label ?? (value ? (valueLabel ?? value) : undefined)

  // Each opening starts from the whole list.
  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) setQuery('')
    onOpenChange?.(next)
  }

  function handleSelect(next: T) {
    onChange(next)
    handleOpenChange(false)
  }

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        id={id}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        aria-label={`${label}: ${shown ?? placeholder ?? 'none'}`}
        className={cn(
          // Its own width in a toolbar row: shrinking hid the value and pushed
          // the chevron out of the border. Only a long value truncates.
          'flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[9px] border border-input bg-card px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          inForm && 'w-full min-w-0 shrink text-sm',
          className,
        )}
      >
        {!inForm && <span className="text-muted-foreground">{label}</span>}
        <span
          className={cn(
            'truncate',
            inForm ? 'min-w-0 flex-1 text-left' : 'max-w-40 font-medium',
            shown === undefined && 'text-muted-foreground',
          )}
        >
          {shown ?? placeholder}
        </span>
        {/* At the right edge whatever width the trigger is given. */}
        <ChevronDown
          className="ml-auto size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          // Lines up with the trigger's right edge (it usually ends a toolbar
          // row) and keeps the page gutter from the screen's edges.
          align="end"
          sideOffset={4}
          collisionPadding={16}
          className={cn(
            'z-50 flex max-h-[min(360px,var(--radix-popover-content-available-height))] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded border border-border bg-card shadow-lg',
            inForm ? 'w-[var(--radix-popover-trigger-width)] min-w-64' : 'w-64',
          )}
        >
          <Command
            label={label}
            filter={filterByLabel}
            defaultValue={value}
            loop
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 text-muted-foreground">
              <Search className="size-3.5 shrink-0" aria-hidden="true" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder={searchPlaceholder}
                className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Command.List className="min-h-0 flex-1 overflow-y-auto p-1.5">
              <Command.Empty className="px-2 py-6 text-center text-xs text-muted-foreground">
                {emptyText}
              </Command.Empty>
              {options.map((option) => (
                <SearchableRow
                  key={option.value}
                  option={option}
                  selected={option.value === value}
                  onChoose={handleSelect}
                />
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

interface SearchableRowProps<T extends string> {
  option: SearchableOption<T>
  selected: boolean
  onChoose: (value: T) => void
}

function SearchableRow<T extends string>({ option, selected, onChoose }: SearchableRowProps<T>) {
  function handleSelect() {
    onChoose(option.value)
  }

  return (
    <Command.Item
      value={option.value}
      keywords={[option.label]}
      onSelect={handleSelect}
      aria-current={selected ? 'true' : undefined}
      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-foreground data-[selected=true]:bg-accent"
    >
      {selected ? (
        <Check className="size-3.5 shrink-0 text-primary-ink" role="img" aria-label="Selected" />
      ) : (
        <span className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      {option.detail ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{option.label}</span>
          <span className="truncate text-2xs text-muted-foreground">{option.detail}</span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">{option.label}</span>
      )}
      {option.count !== undefined && (
        <span className="text-2xs tabular-nums text-muted-foreground">{option.count}</span>
      )}
    </Command.Item>
  )
}

interface SearchableMultiSelectProps<T extends string> {
  /** Names the trigger and list for screen readers, e.g. "Projects". */
  label: string
  values: T[]
  onChange: (values: T[]) => void
  options: SearchableOption<T>[]
  searchPlaceholder: string
  /** The trigger summary, e.g. `(n) => n === 1 ? '1 project' : `${n} projects``. */
  summary: (count: number) => string
  emptyText?: string
  className?: string
}

/**
 * A multi-select whose options can be searched: the same 36 px trigger as
 * `SearchableSelect`, opening a checkable list that stays open as you pick,
 * with the chosen options shown as removable chips below. For picking the set
 * of projects (or workspaces) a bundle key reaches.
 */
export function SearchableMultiSelect<T extends string>({
  label,
  values,
  onChange,
  options,
  searchPlaceholder,
  summary,
  emptyText = 'Nothing matches.',
  className,
}: SearchableMultiSelectProps<T>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const selected = new Set(values)

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) setQuery('')
  }

  function toggle(value: T) {
    onChange(selected.has(value) ? values.filter((v) => v !== value) : [...values, value])
  }

  const chosen = options.filter((o) => selected.has(o.value))

  return (
    <div className="flex flex-col gap-2">
      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger
          aria-label={`${label}: ${summary(values.length)}`}
          className={cn(
            'flex h-10 w-56 shrink-0 items-center gap-2 whitespace-nowrap rounded-[9px] border border-input bg-card px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            className,
          )}
        >
          <span className="text-muted-foreground">{label}</span>
          <span className="max-w-32 truncate font-medium">{summary(values.length)}</span>
          <ChevronDown
            className="ml-auto size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={16}
            className="z-50 flex max-h-[min(360px,var(--radix-popover-content-available-height))] w-64 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded border border-border bg-card shadow-lg"
          >
            <Command
              label={label}
              filter={filterByLabel}
              loop
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 text-muted-foreground">
                <Search className="size-3.5 shrink-0" aria-hidden="true" />
                <Command.Input
                  value={query}
                  onValueChange={setQuery}
                  placeholder={searchPlaceholder}
                  className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
              <Command.List className="min-h-0 flex-1 overflow-y-auto p-1.5">
                <Command.Empty className="px-2 py-6 text-center text-xs text-muted-foreground">
                  {emptyText}
                </Command.Empty>
                {options.map((option) => (
                  <SearchableRow
                    key={option.value}
                    option={option}
                    selected={selected.has(option.value)}
                    onChoose={toggle}
                  />
                ))}
              </Command.List>
            </Command>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {chosen.length > 0 && (
        <span className="flex flex-wrap gap-1.5">
          {chosen.map((option) => (
            <span
              key={option.value}
              className="flex items-center gap-1 rounded-md bg-accent px-2 py-0.5 text-2xs text-foreground"
            >
              {option.label}
              <button
                type="button"
                aria-label={`Remove ${option.label}`}
                onClick={() => toggle(option.value)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </span>
      )}
    </div>
  )
}
