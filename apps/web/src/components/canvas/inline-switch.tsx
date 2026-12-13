import { SwitchField } from '../ui/switch-field'

interface InlineSwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
}

/** "Inline, no step": a step or a custom node runs in the body, without durability. */
export function InlineSwitch({ checked, onChange }: InlineSwitchProps) {
  return (
    <SwitchField
      label="Inline, no step"
      hint="Runs in the body. No retries, timeout or durability."
      checked={checked}
      onCheckedChange={onChange}
    />
  )
}
