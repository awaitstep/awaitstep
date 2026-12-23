import { useState, type MouseEvent } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { highlightFor } from '../../lib/ide/step-map'
import { markedFileOf } from '../../lib/ide/tabs'
import { useIdeStore } from '../../stores/ide-store'
import { Button } from '../ui/button'
import { StepSettingsCard } from './step-settings-card'
import { useStepSync } from './step-sync-context'

/** The open step's settings, beside its code. Nothing for a file that is not one step's own. */
export function StepSettingsButton() {
  const { map, nodes } = useStepSync()
  const activePath = useIdeStore((s) => s.activePath)
  const [opened, setOpened] = useState<{ nodeId: string; anchor: HTMLElement } | null>(null)
  const { primary } = highlightFor(map, markedFileOf(activePath))
  const node = primary.length === 1 ? nodes.get(primary[0]!) : undefined

  // Another tab closes the settings: they must not swap to its step under what is being typed.
  if (opened && opened.nodeId !== node?.id) setOpened(null)
  if (!node) return null
  const { id: nodeId, name } = node

  function handleToggle(event: MouseEvent<HTMLButtonElement>) {
    setOpened(opened ? null : { nodeId, anchor: event.currentTarget })
  }

  function handleClose() {
    setOpened(null)
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={handleToggle}
        aria-haspopup="dialog"
        aria-expanded={opened !== null}
        title="Name, fields and where its paths go"
        className="h-7 gap-1.5 px-2 text-xs text-muted-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
      >
        <SlidersHorizontal className="size-3.5" />
        Settings
      </Button>
      {opened?.nodeId === nodeId && (
        <StepSettingsCard
          nodeId={nodeId}
          nodeName={name}
          anchor={opened.anchor}
          align="end"
          onClose={handleClose}
        />
      )}
    </>
  )
}
