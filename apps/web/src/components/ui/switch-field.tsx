import { useId, type ReactNode } from 'react'
import { Switch } from './switch'

interface SwitchFieldProps {
  label: string
  /** One line under the label: what Off does, or where the value goes. */
  hint?: ReactNode
  /** Takes the hint's place in red and is read out. */
  error?: ReactNode
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  /** Why it can't be changed; the switch explains it on hover. */
  disabledReason?: string
}

/** A switch with its label and one line under it; the label toggles it too. */
export function SwitchField({
  label,
  hint,
  error,
  checked,
  onCheckedChange,
  disabledReason,
}: SwitchFieldProps) {
  const id = useId()
  return (
    <div className="flex items-start gap-2.5">
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        label={label}
        disabledReason={disabledReason}
      />
      <label htmlFor={id} className="flex min-w-0 cursor-pointer flex-col gap-0.5">
        <span className="text-sm text-foreground">{label}</span>
        {error ? (
          <span role="alert" className="text-xs text-status-error">
            {error}
          </span>
        ) : (
          hint && <span className="text-xs text-muted-foreground">{hint}</span>
        )}
      </label>
    </div>
  )
}
