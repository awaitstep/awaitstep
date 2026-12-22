import { SwitchField } from '../ui/switch-field'

interface InlineSwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
}

/** "Run inline": a step or a custom node runs in the body, without durability. */
export function InlineSwitch({ checked, onChange }: InlineSwitchProps) {
  return (
    <SwitchField
      label="Run inline"
      hint="As plain code: no retries, timeout or saved result."
      checked={checked}
      onCheckedChange={onChange}
    />
  )
}
