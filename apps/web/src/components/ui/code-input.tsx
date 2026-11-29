import { useState, type ChangeEvent, type ComponentProps, type SyntheticEvent } from 'react'
import { cn } from '../../lib/utils'

type CodeInputProps = Omit<
  ComponentProps<'input'>,
  'value' | 'onChange' | 'maxLength' | 'type' | 'inputMode' | 'pattern'
> & {
  /** The digits typed so far. */
  value: string
  onChange: (value: string) => void
  /** How many digits the code has. */
  length?: number
}

/** The digits of `text`, at most `length` of them: what a typed or pasted code keeps. */
export function codeDigits(text: string, length: number): string {
  return text.replace(/\D/g, '').slice(0, length)
}

/**
 * A short numeric code, one box per digit. One real input lies over the
 * boxes, so typing, Backspace, pasting the whole code and the keyboard's
 * one-time-code suggestion all work as in any text field.
 */
function CodeInput({
  value,
  onChange,
  length = 6,
  className,
  disabled,
  onFocus,
  onBlur,
  ...props
}: CodeInputProps) {
  const [focused, setFocused] = useState(false)
  const digits = codeDigits(value, length)
  const invalid = Boolean(props['aria-invalid'])
  // The box the next digit goes in; with every box full, the last one.
  const active = Math.min(digits.length, length - 1)

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onChange(codeDigits(event.target.value, length))
  }

  // Digits are added and removed at the end only.
  function handleSelect(event: SyntheticEvent<HTMLInputElement>) {
    const input = event.currentTarget
    input.setSelectionRange(input.value.length, input.value.length)
  }

  function handleFocus(event: React.FocusEvent<HTMLInputElement>) {
    setFocused(true)
    onFocus?.(event)
  }

  function handleBlur(event: React.FocusEvent<HTMLInputElement>) {
    setFocused(false)
    onBlur?.(event)
  }

  return (
    <div className={cn('relative w-fit', disabled && 'opacity-50', className)}>
      <div aria-hidden className="flex gap-2">
        {Array.from({ length }, (_, index) => (
          <span
            key={index}
            className={cn(
              'flex h-11 w-10 items-center justify-center rounded-md border border-input font-mono text-lg text-foreground',
              invalid && 'border-destructive',
              focused && index === active && 'border-transparent ring-2 ring-ring',
            )}
          >
            {digits[index] ?? ''}
          </span>
        ))}
      </div>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        autoCorrect="off"
        spellCheck={false}
        maxLength={length}
        value={digits}
        disabled={disabled}
        onChange={handleChange}
        onSelect={handleSelect}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className="absolute inset-0 h-full w-full cursor-text opacity-0 disabled:cursor-not-allowed"
        {...props}
      />
    </div>
  )
}

export { CodeInput }
export type { CodeInputProps }
