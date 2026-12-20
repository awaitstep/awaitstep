import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/utils'

type TriggerAttributes = Pick<
  React.ComponentProps<typeof SelectPrimitive.Trigger>,
  'id' | 'aria-label' | 'aria-describedby' | 'aria-invalid' | 'aria-required' | 'disabled'
>

export interface SelectOption {
  value: string
  label: string
  /** A second line under the label, and muted beside it in the trigger. */
  description?: string
  icon?: React.ReactNode
}

interface SelectProps extends TriggerAttributes {
  value: string
  onValueChange: (value: string) => void
  options: SelectOption[]
  /** `inline`: no box of its own, for a select inside another control (`CopyCommand`'s `leading`). */
  variant?: 'default' | 'inline'
  className?: string
}

const TRIGGER_VARIANT = {
  default: 'h-10 rounded-md border border-input bg-transparent px-3 py-2',
  // Its ring only for the keyboard: a mouse pick leaves the box it sits in plain.
  inline: 'h-7 rounded bg-transparent px-2 hover:bg-muted/60 focus:ring-0 focus-visible:ring-2',
}

export function Select({
  value,
  onValueChange,
  options,
  variant = 'default',
  className,
  ...triggerProps
}: SelectProps) {
  const selected = options.find((opt) => opt.value === value)
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange}>
      <SelectPrimitive.Trigger
        type="button"
        {...triggerProps}
        className={cn(
          'flex items-center justify-between gap-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 [&>span:first-child]:truncate [&>span:first-child]:min-w-0',
          TRIGGER_VARIANT[variant],
          className,
        )}
      >
        <SelectPrimitive.Value>
          <span className="flex min-w-0 items-center gap-2">
            {selected?.icon}
            <span className="truncate">{selected?.label}</span>
            {selected?.description && (
              <span className="truncate text-muted-foreground">{selected.description}</span>
            )}
          </span>
        </SelectPrimitive.Value>
        <SelectPrimitive.Icon>
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-60 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-card shadow-lg"
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                className="relative flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-foreground outline-none data-[highlighted]:bg-muted/70 data-[highlighted]:text-foreground"
              >
                {opt.icon}
                <span className="flex min-w-0 flex-1 flex-col">
                  <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                  {opt.description && (
                    <span className="text-xs text-muted-foreground">{opt.description}</span>
                  )}
                </span>
                <SelectPrimitive.ItemIndicator>
                  <Check className="h-3.5 w-3.5 text-muted-foreground" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
