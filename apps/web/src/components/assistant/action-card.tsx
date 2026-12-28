import type { AssistantAction } from '@awaitstep/ir'
import { useAnswerAction } from '../../data/dashboard/assistant-chats'
import { failureText } from '../../lib/action-toast'
import { actionWords } from '../../lib/assistant/words'
import { itemPath, runPath } from '../../lib/dashboard-paths'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { ChatLine } from './chat-line'
import { ProblemCard } from './problem-card'
import { SentInput } from './sent-input'
import { useThisChat } from './use-chat'

interface ActionCardProps {
  action: AssistantAction
  /** Once it is done, the Assistant takes up its work again. */
  goesOn: boolean
}

/**
 * Something the Assistant can't do by itself, such as deploy, run or delete.
 * All it says comes from the server; the press is what does it.
 */
export function ActionCard({ action, goesOn }: ActionCardProps) {
  const { place, chatId, workflowId, working, over, send, whereIs } = useThisChat()
  const answer = useAnswerAction(place.org, chatId!)
  const words = actionWords(action)

  function handleYes() {
    answer.mutate({ action, yes: true }, { onSuccess: handleAnswered })
  }

  function handleAnswered({ status }: AssistantAction) {
    if (goesOn && !over && status === 'done') void send('', { kind: 'continue' })
  }

  function handleNo() {
    answer.mutate({ action, yes: false })
  }

  if (action.status === 'working' || (answer.isPending && answer.variables.yes)) {
    return <ChatLine mark="working">{words.working}</ChatLine>
  }
  if (action.status === 'cancelled') return <ChatLine mark="not">{words.cancelled}</ChatLine>
  if (action.status === 'failed') {
    return <ProblemCard title={words.failed} line={action.result?.error} />
  }
  if (action.status === 'done') {
    const { runId } = action.result ?? {}
    const item = action.workflowId ? { id: action.workflowId } : null
    const at = item && whereIs(item.id)
    const open =
      at && runId
        ? { href: runPath(at, item, runId), label: 'Open the run' }
        : at && action.kind !== 'delete' && item.id !== workflowId
          ? { href: itemPath(at, item), label: 'Open workflow' }
          : null
    return (
      <div className="flex flex-col items-start gap-2">
        <ChatLine mark="done">{words.done}</ChatLine>
        {open && (
          <Button asChild size="sm" variant="outline">
            <ShellLink href={open.href}>{open.label}</ShellLink>
          </Button>
        )}
      </div>
    )
  }
  if (action.stale) {
    return <ProblemCard title="This is out of date" line="Ask the Assistant again." />
  }
  const error = failureText(answer.error, 'Couldn’t send it. Try again.')
  return (
    <section
      aria-label={words.title}
      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3.5"
    >
      <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{words.title}</h3>
      {words.line && <p className="text-sm text-muted-foreground">{words.line}</p>}
      {action.facts.input && <SentInput input={action.facts.input} open />}
      {error && (
        <p role="alert" className="text-xs text-status-error">
          {error}
        </p>
      )}
      <div className="flex gap-2 pt-1">
        <Button
          type="button"
          variant={words.destructive ? 'destructive' : 'default'}
          onClick={handleYes}
          disabled={working || answer.isPending}
        >
          {words.button}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={handleNo}
          disabled={working || answer.isPending}
        >
          Cancel
        </Button>
      </div>
    </section>
  )
}
