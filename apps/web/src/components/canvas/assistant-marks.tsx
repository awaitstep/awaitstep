import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { AssistantProposedChange } from '@awaitstep/ir'
import { useAssistantChat } from '../../data/dashboard/assistant-chats'
import { cn } from '../../lib/utils'

export type AssistantMark = 'New' | 'Changed'

const NONE: Readonly<Record<string, AssistantMark>> = {}
const AssistantMarksContext = createContext(NONE)

/** What the Assistant's last message did to this node, while that still stands. */
export function useAssistantMark(nodeId: string | null): AssistantMark | undefined {
  const marks = useContext(AssistantMarksContext)
  return nodeId !== null && Object.hasOwn(marks, nodeId) ? marks[nodeId] : undefined
}

/** New or Changed, on the node it is about. */
export function AssistantMarkChip({
  mark,
  className,
}: {
  mark: AssistantMark
  className?: string
}) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full bg-primary px-2 py-0.5 text-2xs font-medium text-primary-foreground',
        className,
      )}
    >
      {mark}
    </span>
  )
}

interface AssistantMarksProps {
  org: string
  /** The chat open beside the canvas; null with none, or while it is being answered. */
  chatId: string | null
  workflowId: string
  /** What waits for a Keep or Discard, while that is what the canvas shows. */
  proposed: readonly AssistantProposedChange[] | null
  children: ReactNode
}

/** By node, what Steppy would do to it. */
export function proposedMarks(
  changes: readonly AssistantProposedChange[],
): Readonly<Record<string, AssistantMark>> {
  return Object.fromEntries(
    changes
      .filter(({ kind, change }) => kind === 'node' && change !== 'removed')
      .map(({ ref, change }): [string, AssistantMark] => [
        ref,
        change === 'new' ? 'New' : 'Changed',
      ]),
  )
}

/** Marks what waits to be kept or discarded, else the nodes the open chat's last message added or changed, until the next one or an undo. */
export function AssistantMarks({
  org,
  chatId,
  workflowId,
  proposed,
  children,
}: AssistantMarksProps) {
  const last = useAssistantChat(org, chatId, false).data?.turns.at(-1)
  const marks = useMemo(() => {
    if (proposed) return proposedMarks(proposed)
    const list = last?.changes.find((changes) => changes.workflowId === workflowId)
    const undo = last?.undo.find((u) => u.workflowId === workflowId)
    if (!list || !undo?.current || undo.undone) return NONE
    return Object.fromEntries([
      ...list.changed.map(({ id }): [string, AssistantMark] => [id, 'Changed']),
      ...list.added.map(({ id }): [string, AssistantMark] => [id, 'New']),
    ])
  }, [last, workflowId, proposed])
  return <AssistantMarksContext.Provider value={marks}>{children}</AssistantMarksContext.Provider>
}
