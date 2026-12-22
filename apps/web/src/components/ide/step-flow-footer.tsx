import { Button } from '../ui/button'

interface StepFlowFooterProps {
  canInsert: boolean
  onCancel: () => void
  /** Custom node chosen, none picked yet: picking one is the way on. */
  picking: boolean
  /** What still stops Add ("Fill in Action and User Message"). */
  notice: string | null
  noun: 'step' | 'node'
}

export function StepFlowFooter({
  canInsert,
  onCancel,
  picking,
  notice,
  noun,
}: StepFlowFooterProps) {
  return (
    <div className="mt-auto flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3">
      {notice && <p className="mr-auto min-w-0 truncate text-xs text-muted-foreground">{notice}</p>}
      <Button type="button" variant="ghost" size="sm" onClick={onCancel} className="shrink-0">
        Cancel
      </Button>
      {!picking && (
        <Button type="submit" size="sm" disabled={!canInsert} className="shrink-0">
          {`Add ${noun}`}
        </Button>
      )}
    </div>
  )
}
