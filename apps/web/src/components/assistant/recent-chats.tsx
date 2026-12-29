import type { AssistantRecent } from '@awaitstep/ir'
import { itemPath } from '../../lib/dashboard-paths'
import { timeAgoOrDay } from '../../lib/time'
import { ShellLink } from '../ui/shell-link'
import { Character } from './character'

interface RecentChatsProps {
  org: string
  /** At least one. */
  recent: readonly AssistantRecent[]
  /** One is opening in the editor. */
  onOpened: () => void
}

/** The workflows a viewer last had a chat about: each opens with that chat beside it. */
export function RecentChats({ org, recent, onOpened }: RecentChatsProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pb-3.5">
      <div className="mt-auto flex flex-col items-center gap-3 px-2.5 pb-4">
        <Character looks className="size-21 animate-in fade-in-0 zoom-in-95 duration-300" />
        <p className="text-center text-xl font-semibold">Continue where we left off?</p>
      </div>
      <ul>
        {recent.map(({ id, name, chatId, project, workspace, projectName, at }) => (
          <li key={id}>
            <ShellLink
              href={`${itemPath({ org, project, workspace }, { id })}?${new URLSearchParams({ chat: chatId })}`}
              onClick={onOpened}
              className="flex min-h-13 items-center gap-3 rounded-lg px-2.5 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm">{name}</span>
                <span className="truncate text-xs text-muted-foreground">{projectName}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{timeAgoOrDay(at)}</span>
            </ShellLink>
          </li>
        ))}
      </ul>
    </div>
  )
}
