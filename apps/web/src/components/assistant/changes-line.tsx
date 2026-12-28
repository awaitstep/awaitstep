import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { AssistantChangeList } from '@awaitstep/ir'
import { changesLine } from '../../lib/assistant/words'
import { itemPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { cn } from '../../lib/utils'
import { ShellLink } from '../ui/shell-link'
import { ChatLine } from './chat-line'

interface ChangesLineProps {
  /** Where that workflow is; null when it can't be opened. */
  place: WorkspaceSlugs | null
  changes: AssistantChangeList
  /** The workflow is another than the one open. */
  elsewhere: boolean
}

/** "Added 5 nodes": what a message changed in one workflow, by name once opened. */
export function ChangesLine({ place, changes, elsewhere }: ChangesLineProps) {
  const [open, setOpen] = useState(false)
  const { where } = changes
  const rows = [
    ...changes.added.map(({ name }) => ({ what: 'New', name })),
    ...changes.changed.map(({ name }) => ({ what: 'Changed', name })),
    ...changes.removed.map((name) => ({ what: 'Removed', name })),
    ...changes.files.map((name) => ({ what: 'File', name })),
  ]

  function handleToggle() {
    setOpen(!open)
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        className="flex items-center justify-between gap-2 rounded text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChatLine mark="done">
          {changesLine(changes)}
          {(elsewhere || where) && ` in ${changes.workflowName}`}
        </ChatLine>
        <ChevronRight
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
          aria-hidden="true"
        />
      </button>
      {where && (
        <p className="pl-6.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {where.project} / {where.workspace}
        </p>
      )}
      {open && (
        <ul className="flex flex-col gap-1 pl-6.5 text-xs">
          {rows.map(({ what, name }, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{name}</span>
              <span className="shrink-0 text-muted-foreground">{what}</span>
            </li>
          ))}
        </ul>
      )}
      {elsewhere && place && (
        <ShellLink
          href={itemPath(place, { id: changes.workflowId })}
          className="self-start pl-6.5 text-xs text-foreground underline underline-offset-2"
        >
          Open {changes.workflowName}
        </ShellLink>
      )}
    </div>
  )
}
