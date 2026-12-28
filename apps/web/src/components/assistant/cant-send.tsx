import type { AssistantStatus } from '@awaitstep/ir'
import { problemWords, type CannotSend } from '../../lib/assistant/words'
import { orgSettingsPath } from '../../lib/dashboard-paths'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { Character } from './character'
import { ProblemCard } from './problem-card'

interface CantSendProps {
  org: string
  status: AssistantStatus
  reason: CannotSend
}

function SettingsLink({ org, children }: { org: string; children: string }) {
  return (
    <Button asChild size="xs" variant="outline">
      <ShellLink href={orgSettingsPath(org, 'assistant')}>{children}</ShellLink>
    </Button>
  )
}

/** In place of the message box, under a chat that has begun. */
export function CantSendCard({ org, status, reason }: CantSendProps) {
  const { title, line, button } = problemWords(reason, { status, changed: false })
  return (
    <ProblemCard
      mood="zz"
      title={title}
      line={line}
      action={button && <SettingsLink org={org}>{button}</SettingsLink>}
    />
  )
}

/** In place of everything, where there is no chat yet. */
export function CantSendNotice({ org, status, reason }: CantSendProps) {
  const { title, line, button } = problemWords(reason, { status, changed: false })
  return (
    <div className="m-auto flex flex-col items-center gap-4 px-7 text-center">
      <Character mood="zz" className="size-24 animate-in fade-in-0 zoom-in-95 duration-300" />
      <p className="text-xl font-semibold">{title}</p>
      {line && <p className="-mt-2 text-sm text-muted-foreground">{line}</p>}
      {button && <SettingsLink org={org}>{button}</SettingsLink>}
    </div>
  )
}
