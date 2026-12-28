import { useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { cn } from '../../lib/utils'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { Button } from '../ui/button'
import { EnvVarsForm } from '../workflows/env-vars-form'
import { focusCanvasAction } from './canvas-tool-button'

/**
 * The workflow's variables, in a card beside the tool bar. Closing it, or
 * opening another tool, keeps what was typed: it stays mounted, out of sight,
 * until that is saved or discarded.
 */
export function VariablesPanel({ workflowId }: { workflowId: string }) {
  const open = useCanvasLayoutStore((s) => s.openTool === 'variables')
  const edited = useCanvasLayoutStore((s) => s.variablesEdited)
  const setEdited = useCanvasLayoutStore((s) => s.setVariablesEdited)
  const asked = useCanvasLayoutStore((s) => s.variablesAsked)
  const askForVariables = useCanvasLayoutStore((s) => s.askForVariables)
  const closeTool = useCanvasLayoutStore((s) => s.closeTool)
  // A new form starts again from what is stored.
  const [formKey, setFormKey] = useState(0)
  if (!open && !edited) return null

  function handleClose() {
    if (!open) return
    closeTool('variables')
    focusCanvasAction('variables')
  }

  function handleDone() {
    setEdited(false)
    askForVariables(null)
    setFormKey((key) => key + 1)
    handleClose()
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.stopPropagation()
    handleClose()
  }

  return (
    <aside
      aria-label="Variables"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
      className={cn(
        'flex max-h-full w-[min(640px,calc(100vw-7rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg outline-none',
        !open && 'hidden',
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 py-2 pl-3 pr-2">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs font-semibold text-foreground">Variables</span>
          <span className="text-2xs text-muted-foreground">
            Names starting with SECRET_ are encrypted
          </span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleClose}
          title="Close"
          aria-label="Close variables"
          className="size-7 text-muted-foreground"
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      <EnvVarsForm
        key={formKey}
        card
        shown={open}
        workflowId={workflowId}
        asked={asked?.workflowId === workflowId ? asked : undefined}
        onDone={handleDone}
        onEditedChange={setEdited}
      />
    </aside>
  )
}
