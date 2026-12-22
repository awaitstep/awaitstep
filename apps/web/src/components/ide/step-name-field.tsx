import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'

interface StepNameFieldProps {
  name: string
  /** The file the step gets, shown once there is a name to make it from. */
  fileStem: string
  error: string | null
  onNameChange: (name: string) => void
}

/** Add step's name, the same beside the quick form and the map. */
export function StepNameField({ name, fileStem, error, onNameChange }: StepNameFieldProps) {
  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    onNameChange(event.target.value)
  }

  return (
    <FormField
      label="Name"
      hint={name.trim() === '' ? undefined : `Its code goes in steps/${fileStem}.ts`}
      error={error}
    >
      <Input
        autoFocus
        aria-label="Step name"
        value={name}
        maxLength={256}
        onChange={handleChange}
        placeholder="Send welcome email"
      />
    </FormField>
  )
}
