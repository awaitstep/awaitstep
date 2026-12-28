import type { ReactNode } from 'react'
import { Redo2, Undo2 } from 'lucide-react'
import type { AssistantTurn } from '@awaitstep/ir'
import type { useSetUndone } from '../../data/dashboard/assistant-chats'
import { failureLine } from '../../lib/action-toast'
import { itemPagePath } from '../../lib/dashboard-paths'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { ProblemCard } from './problem-card'
import { useThisChat } from './use-chat'

export type SetUndone = ReturnType<typeof useSetUndone>

/** The one thing to do next, and beside it the way back. */
export function NextStep({
  turn,
  setUndone,
  note,
  children,
}: {
  turn: AssistantTurn
  setUndone: SetUndone
  /** Under the button: what pressing it means. */
  note?: string
  children?: ReactNode
}) {
  const { working, unsaved, whereIs } = useThisChat()
  const { undo } = turn
  const undone = undo.length > 0 && undo.every((u) => u.undone)
  // Not once something else changed: that would go with it.
  const offered = undo.length > 0 && !unsaved && undo.every((u) => u.current)

  function handleUndo() {
    setUndone.mutate({ undo, undone: true })
  }

  function handleRedo() {
    setUndone.mutate({ undo, undone: false })
  }

  const at = undo[0] ? whereIs(undo[0].workflowId) : null
  const problem = setUndone.error && (
    <ProblemCard
      title={
        setUndone.variables.undone ? 'Couldn’t undo these changes' : 'Couldn’t redo these changes'
      }
      line={failureLine(setUndone.error, 'Try again in a moment.')}
      action={
        undo[0] &&
        at && (
          <Button asChild size="xs" variant="outline">
            <ShellLink href={itemPagePath(at, { id: undo[0].workflowId }, 'overview')}>
              See versions
            </ShellLink>
          </Button>
        )
      }
    />
  )

  if (undone) {
    return (
      <div className="flex flex-col gap-2">
        {problem}
        <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
          Undone
          {offered && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={handleRedo}
              loading={setUndone.isPending}
              disabled={working}
            >
              <Redo2 aria-hidden="true" />
              Redo these changes
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (!children && !offered && !problem) return null
  return (
    <div className="flex flex-col gap-2">
      {problem}
      {(children || offered) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {children}
          {offered && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className={cn('text-muted-foreground', !children && '-ml-4 md:-ml-2.5')}
              onClick={handleUndo}
              loading={setUndone.isPending}
              disabled={working}
            >
              <Undo2 aria-hidden="true" />
              Undo these changes
            </Button>
          )}
        </div>
      )}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {offered && turn.libraryChanged && (
        <p className="text-xs text-muted-foreground">Library changes stay when you undo.</p>
      )}
    </div>
  )
}
