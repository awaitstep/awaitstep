import { ChevronLeft, X } from 'lucide-react'
import type { AddKind } from '../../hooks/use-add-node-draft'
import { Button } from '../ui/button'
import { DialogTitle } from '../ui/dialog'
import { SegmentedTab, SegmentedTabList, SegmentedTabs } from '../ui/segmented-tabs'

interface StepFlowHeaderProps {
  mode: 'fast' | 'map'
  onClose: () => void
  onBack: () => void
  kind: AddKind
  onKindChange: (kind: AddKind) => void
}

/** Add node's title, with what to add beside it: a new step or a custom node. */
export function StepFlowHeader({ mode, onClose, onBack, kind, onKindChange }: StepFlowHeaderProps) {
  function handleKindChange(value: string) {
    onKindChange(value as AddKind)
  }

  return (
    <div className="flex items-center gap-2 border-b border-border px-5 py-3">
      {mode === 'map' && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="Back"
          className="-ml-2 h-7 w-7 shrink-0 text-muted-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
      )}
      <DialogTitle className="min-w-0 flex-1 truncate">
        {mode === 'map' ? 'Where should it go?' : 'Add node'}
      </DialogTitle>
      {mode === 'fast' && (
        <SegmentedTabs value={kind} onValueChange={handleKindChange} aria-label="What to add">
          <SegmentedTabList>
            <SegmentedTab value="step">New step</SegmentedTab>
            <SegmentedTab value="custom">Custom node</SegmentedTab>
          </SegmentedTabList>
        </SegmentedTabs>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onClose}
        aria-label="Close"
        className="-mr-2 h-7 w-7 shrink-0 text-muted-foreground"
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  )
}
