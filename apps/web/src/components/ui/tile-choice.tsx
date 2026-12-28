import { useId } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'
import { cardTone } from './choice-card'

export interface TileOption<Value extends string> {
  value: Value
  label: string
  icon: LucideIcon
  disabled?: boolean
}

interface TileChoiceProps<Value extends string> {
  /** Names the group for screen readers. */
  label: string
  options: TileOption<Value>[]
  value: Value
  onChange: (value: Value) => void
  /** Why an option can't be picked, read with the group. */
  describedBy?: string
}

/** One of a few kinds as small tiles, an icon over its name. Native radios underneath. */
export function TileChoice<Value extends string>({
  label,
  options,
  value,
  onChange,
  describedBy,
}: TileChoiceProps<Value>) {
  const name = useId()
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-describedby={describedBy}
      className="grid grid-cols-[repeat(auto-fit,minmax(84px,1fr))] gap-2"
    >
      {options.map(({ value: option, label: text, icon: Icon, disabled }) => (
        <label
          key={option}
          className={cn(
            'relative flex cursor-pointer flex-col items-center gap-1.5 rounded border px-1 py-2.5 text-xs font-medium text-foreground transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
            cardTone(option === value),
            disabled && 'cursor-not-allowed opacity-50',
          )}
        >
          <input
            type="radio"
            name={name}
            value={option}
            checked={option === value}
            disabled={disabled}
            onChange={() => onChange(option)}
            className="sr-only"
          />
          <Icon className="size-4" aria-hidden="true" />
          {text}
        </label>
      ))}
    </div>
  )
}
