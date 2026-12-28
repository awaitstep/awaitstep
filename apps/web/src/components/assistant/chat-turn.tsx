import { useState } from 'react'
import type { AssistantNote, AssistantSecretAsk, AssistantTurn } from '@awaitstep/ir'
import { useAnswerAction } from '../../data/dashboard/assistant-chats'
import { failureLine } from '../../lib/action-toast'
import { goesOnAfter } from '../../lib/assistant/goes-on'
import { actionWords, stoppedLine } from '../../lib/assistant/words'
import { projectPagePath, withNewDialog } from '../../lib/dashboard-paths'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { ActionCard } from './action-card'
import { AnswerText } from './answer-text'
import { ChangesLine } from './changes-line'
import { ChatLine } from './chat-line'
import { ChatProblem } from './chat-problem'
import { NextStep } from './next-step'
import { ProblemCard } from './problem-card'
import { SecretField } from './secret-field'
import { SentInput } from './sent-input'
import { TestOutcome } from './test-outcome'
import { useThisChat } from './use-chat'
import { WorkBubble, WorkedFor } from './work-steps'

/** What the person said, or what the page said for them. */
export function PersonSaid({ text, note }: { text: string; note: AssistantNote | null }) {
  if (note?.kind === 'secret-saved') {
    return <ChatLine mark="done">Saved {note.name} to Variables</ChatLine>
  }
  return (
    <p className="max-w-[85%] self-end whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {note ? 'Continue' : text}
    </p>
  )
}

interface ChatTurnProps {
  turn: AssistantTurn
  /** The newest message: only it has buttons for what comes next. */
  latest: boolean
  /** Secrets it asks for that are not saved yet. */
  secrets: AssistantSecretAsk[]
  /** Its answer was written here just now, with what it did open or not. */
  justWritten?: { open: boolean }
}

/** One message and what came of it. */
export function ChatTurn({ turn, latest, secrets, justWritten }: ChatTurnProps) {
  const { place, workflowId, send, whereIs } = useThisChat()
  const { state, reason, actions } = turn
  const [open, setOpen] = useState(justWritten?.open ?? false)
  const tests = actions.filter((action) => action.kind === 'test')
  const test = tests.at(-1)
  const tested = test && (test.status === 'done' || test.status === 'failed')

  function handleToggle() {
    setOpen(!open)
  }

  function handleContinue() {
    void send('', { kind: 'continue' })
  }

  return (
    <article className="flex flex-col gap-4">
      <PersonSaid text={turn.text} note={turn.note} />
      {turn.worked !== null && (
        <WorkedFor
          org={place.org}
          turnId={turn.id}
          seconds={turn.worked}
          open={open}
          onToggle={handleToggle}
        />
      )}
      {turn.changes.map((changes) => (
        <ChangesLine
          key={changes.workflowId}
          place={whereIs(changes.workflowId)}
          changes={changes}
          elsewhere={workflowId !== null && changes.workflowId !== workflowId}
        />
      ))}
      {turn.answer && (
        <div className={justWritten && 'animate-in fade-in-0 duration-300'}>
          <AnswerText text={turn.answer} />
        </div>
      )}
      {state === 'running' && <WorkBubble line="Working" />}
      {secrets.map((ask) => (
        <SecretField key={ask.name} ask={ask} />
      ))}
      {latest && turn.needsAccount && (
        <Button asChild className="self-start">
          <ShellLink href={withNewDialog(projectPagePath(place, 'connections'), 'connection')}>
            Connect Cloudflare
          </ShellLink>
        </Button>
      )}
      {actions
        .filter((action) => action.kind !== 'test')
        .map((action) => (
          <ActionCard key={action.id} action={action} goesOn={goesOnAfter(action, actions)} />
        ))}
      {latest && state === 'failed' && reason && reason !== 'stopped' && (
        <ChatProblem reason={reason} changed={turn.changes.length > 0} onAgain={handleContinue} />
      )}
      {state === 'stopped' && <ChatLine mark="not">{stoppedLine(turn.changes)}</ChatLine>}
      {tested ? (
        <TestOutcome turn={turn} action={test} latest={latest} />
      ) : (
        <WayOn turn={turn} latest={latest} onContinue={handleContinue} />
      )}
    </article>
  )
}

function WayOn({
  turn,
  latest,
  onContinue,
}: {
  turn: AssistantTurn
  latest: boolean
  onContinue: () => void
}) {
  const { place, chatId, working } = useThisChat()
  const answer = useAnswerAction(place.org, chatId!)
  const test = turn.actions.filter((action) => action.kind === 'test').at(-1)

  function handleTest() {
    answer.mutate({ action: test!, yes: true })
  }

  if (test?.status === 'working' || answer.isPending) {
    return <ChatLine mark="working">Testing</ChatLine>
  }
  if (latest && turn.state === 'stopped') {
    return (
      <NextStep turn={turn}>
        <Button type="button" onClick={onContinue} disabled={working}>
          Continue
        </Button>
      </NextStep>
    )
  }
  if (!latest || test?.status !== 'waiting' || test.stale) return <NextStep turn={turn} />
  return (
    <>
      {answer.error && (
        <ProblemCard
          title="Couldn’t run the test"
          line={failureLine(answer.error, 'Try again in a moment.')}
        />
      )}
      {test.facts.input && <SentInput input={test.facts.input} />}
      <NextStep turn={turn} note={actionWords(test).line}>
        <Button type="button" onClick={handleTest} disabled={working}>
          Test it
        </Button>
      </NextStep>
    </>
  )
}
