import { cn } from '../../lib/utils'

interface ToggleChipsProps {
  options: { value: string; label: string }[]
  /** The options that are on. */
  value: string[]
  onChange: (value: string[]) => void
  disabled?: boolean
  /** Ids and `aria-*` from `FormField`, passed on to the group. */
  id?: string
  'aria-describedby'?: string
  'aria-labelledby'?: string
  'aria-invalid'?: boolean
  'aria-required'?: boolean
}

/** Every option shown as a chip, each on or off: a multiple choice with nothing hidden. */
export function ToggleChips({
  options,
  value,
  onChange,
  disabled,
  ...groupProps
}: ToggleChipsProps) {
  function handleToggle(option: string) {
    onChange(value.includes(option) ? value.filter((v) => v !== option) : [...value, option])
  }

  return (
    <span role="group" {...groupProps} className="flex flex-wrap gap-1.5">
      {options.map((option) => {
        const on = value.includes(option.value)
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => handleToggle(option.value)}
            className={cn(
              'h-7 rounded-md border px-2.5 font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
              on
                ? 'border-primary-ink/40 bg-primary-ink/10 text-primary-ink'
                : 'border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </span>
  )
}
