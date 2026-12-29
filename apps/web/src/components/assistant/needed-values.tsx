import { useRef, useState } from 'react'
import type { AssistantVariableAsk } from '@awaitstep/ir'
import { ApiClientProvider } from '../../contexts/api-client-context'
import { EditorAccessProvider } from '../../contexts/editor-scope-context'
import { useWorkflowValues } from '../../data/dashboard/assistant-chats'
import { neededLine, savedLine } from '../../lib/assistant/words'
import { secretDisplayName } from '../../lib/env-var-parser'
import { VIEW_ONLY_MESSAGE } from '../../lib/ide/editability'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { Button } from '../ui/button'
import { EnvVarsDialog } from '../workflows/env-vars-dialog'
import { ChatLine } from './chat-line'
import { useThisChat } from './use-chat'

/** The values an answer asked for, all of one workflow: added in its Variables, and told to Steppy once, by name. */
export function NeededValues({ asks }: { asks: AssistantVariableAsk[] }) {
  const { place, workflowId: openWorkflow, onCanvas, send, working, refused } = useThisChat()
  const { workflowId, workflowName } = asks[0]!
  const values = useWorkflowValues(place.org, workflowId).data
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  if (!values) return null

  const missing = asks.filter(({ name }) => !values.names.includes(name))
  const saved = asks.length - missing.length
  const access = {
    canEdit: values.canEdit,
    canDeploy: false,
    canShare: false,
    canMove: false,
    reason: values.canEdit ? null : VIEW_ONLY_MESSAGE,
  }
  const asked = {
    rows: missing.map(({ name, plain }) => ({
      name: secretDisplayName(name, !plain),
      value: plain?.value ?? '',
    })),
    onSaved: handleSaved,
  }

  function tellAll() {
    const namesOf = (secret: boolean) =>
      asks.filter(({ plain }) => !plain === secret).map(({ name }) => name)
    void send('', { note: { kind: 'saved', secrets: namesOf(true), plain: namesOf(false) } })
  }

  function handleSaved(names: string[]) {
    if (missing.every(({ name }) => names.includes(name))) tellAll()
  }

  function handleOpen() {
    const canvas = useCanvasLayoutStore.getState()
    // What is typed in the canvas's own card stays there: the names join it.
    if (onCanvas && openWorkflow === workflowId && canvas.variablesEdited) {
      canvas.askForVariables({ ...asked, workflowId })
    } else {
      setOpen(true)
    }
  }

  function returnFocus() {
    button.current?.focus()
  }

  return (
    <>
      {saved > 0 && <ChatLine mark="done">{savedLine(saved)}</ChatLine>}
      {missing.length > 0 && (
        <p className="text-sm leading-relaxed">{neededLine(missing.length, asks.length)}</p>
      )}
      {missing.length > 0 && !values.canEdit && (
        <p className="text-sm text-muted-foreground">{access.reason}</p>
      )}
      {missing.length > 0 && values.canEdit && (
        <Button
          ref={button}
          type="button"
          size="xs"
          className="self-start"
          disabled={working}
          onClick={handleOpen}
        >
          {missing.length === 1 ? 'Add value' : 'Add values'}
        </Button>
      )}
      {/* They are all there and Steppy wasn't told: saved on another page, or the message was kept back. */}
      {missing.length === 0 && !working && !refused && (
        <Button type="button" size="xs" className="self-start" onClick={tellAll}>
          Continue
        </Button>
      )}
      <ApiClientProvider scope={values}>
        <EditorAccessProvider value={access}>
          <EnvVarsDialog
            workflowId={workflowId}
            title={`Variables for ${workflowName}`}
            asked={asked}
            open={open}
            onOpenChange={setOpen}
            returnFocus={returnFocus}
          />
        </EditorAccessProvider>
      </ApiClientProvider>
    </>
  )
}
