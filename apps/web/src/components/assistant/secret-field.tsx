import { useState, type SubmitEvent } from 'react'
import type { AssistantSecretAsk } from '@awaitstep/ir'
import { useSaveSecret } from '../../data/dashboard/assistant-chats'
import { failureText } from '../../lib/action-toast'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { useThisChat } from './use-chat'

/** A secret the workflow needs, typed here instead of in the chat: the model only hears its name. */
export function SecretField({ ask }: { ask: AssistantSecretAsk }) {
  const { place, working, send } = useThisChat()
  const { name, workflowName } = ask
  const save = useSaveSecret(place, ask)
  const [value, setValue] = useState('')

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (save.isPending || save.isSuccess || !value.trim()) return
    save.mutate(value, { onSuccess: handleSaved })
  }

  function handleSaved() {
    setValue('')
    void send('', { kind: 'secret-saved', name })
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <FormField
        label={name}
        hint={`Saved as a secret in Variables, not in this chat. ${workflowName} can use it.`}
        error={failureText(save.error, 'Couldn’t save the secret.')}
      >
        <Input
          type="password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="new-password"
          data-1p-ignore
          data-lpignore="true"
        />
      </FormField>
      <Button
        type="submit"
        className="self-start"
        loading={save.isPending}
        disabled={working || !value.trim()}
      >
        Save secret
      </Button>
    </form>
  )
}
