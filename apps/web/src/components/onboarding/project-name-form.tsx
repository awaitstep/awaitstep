import { useId, useState, type ChangeEvent, type SubmitEvent } from 'react'
import { stripUnsafeText } from '@awaitstep/ir'
import { Button } from '../ui/button'
import { Input } from '../ui/input'

const DEFAULT_LABEL = 'Use default name, My project'

interface ProjectNameFormProps {
  /** The message that asks. */
  questionId: string
  saving: boolean
  /** The name is settled and the next step is on its way. */
  leaving: boolean
  error: string | undefined
  onEdit: () => void
  onSubmit: (name: string) => void
  onDefault: () => void
}

/** The answer to "What should we call your first project?", on one line under the question. */
export function ProjectNameForm({
  questionId,
  saving,
  leaving,
  error,
  onEdit,
  onSubmit,
  onDefault,
}: ProjectNameFormProps) {
  const errorId = useId()
  const [typed, setTyped] = useState('')
  const name = stripUnsafeText(typed).trim()
  const busy = saving || leaving

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    if (error) onEdit()
    setTyped(event.target.value)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (!busy && name !== '') onSubmit(name)
  }

  return (
    <form onSubmit={handleSubmit} className="steppy-answer ml-14 mt-4 pl-4">
      <div className="flex items-center gap-4">
        <Input
          value={typed}
          onChange={handleChange}
          readOnly={busy}
          aria-label="Project name"
          aria-invalid={error !== undefined}
          aria-describedby={error ? errorId : questionId}
          placeholder="For example, Store"
          maxLength={255}
          autoComplete="off"
          autoFocus
          className="-ml-2 min-w-0 flex-1 border-0 px-2 text-base font-medium caret-primary-ink placeholder:text-muted-foreground"
        />
        {name === '' ? (
          <Button
            type="button"
            variant="link"
            className="px-0 text-muted-foreground hover:text-foreground hover:no-underline"
            aria-label={DEFAULT_LABEL}
            title={DEFAULT_LABEL}
            onClick={onDefault}
            loading={leaving}
          >
            Use default
          </Button>
        ) : (
          <Button type="submit" variant="link" className="px-0" loading={busy}>
            Continue
          </Button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-2xs text-status-error">
          {error}
        </p>
      )}
    </form>
  )
}
