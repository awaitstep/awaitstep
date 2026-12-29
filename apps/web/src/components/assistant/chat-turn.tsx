import { useState, type ReactNode } from 'react'
import type {
  AssistantNote,
  AssistantProposal,
  AssistantTurn,
  AssistantVariableAsk,
} from '@awaitstep/ir'
import { useAnswerAction, usePressing, useSetUndone } from '../../data/dashboard/assistant-chats'
import { useDecisions } from '../../data/dashboard/assistant-proposals'
import { useTestStatus } from '../../hooks/use-followed-test'
import { failureLine } from '../../lib/action-toast'
import { followedTest } from '../../lib/assistant/followed-test'
import { goesOnAfter } from '../../lib/assistant/goes-on'
import { answerMood } from '../../lib/assistant/mood'
import { TESTS_PROPOSAL } from '../../lib/assistant/proposal-words'
import { keptOf, waitingOf } from '../../lib/assistant/proposals'
import { showTestPanel } from '../../lib/assistant/show-test-panel'
import { actionWords, savedLine, stoppedLine } from '../../lib/assistant/words'
import { projectPagePath, withNewDialog } from '../../lib/dashboard-paths'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { ActionCard } from './action-card'
import { AnswerRow } from './answer-row'
import { AnswerText } from './answer-text'
import { ChangesLine } from './changes-line'
import { ChatLine } from './chat-line'
import { ChatProblem } from './chat-problem'
import { NeededValues } from './needed-values'
import { NextStep, type SetUndone } from './next-step'
import { ProblemCard } from './problem-card'
import { CodeTags } from './code-tags'
import { MentionText } from './mention-text'
import { DecideAll, ProposedChanges } from './proposed-changes'
import { SentInput } from './sent-input'
import { TestOutcome } from './test-outcome'
import { useThisChat } from './use-chat'
import { WorkBubble, WorkedFor } from './work-steps'

interface PersonSaidProps {
  text: string
  note: AssistantNote | null
  /** What its names point to. */
  mentions?: AssistantTurn['mentions']
  /** The code it was about. */
  code?: AssistantTurn['code']
}

/** What the person said, or what the page said for them. */
export function PersonSaid({ text, note, mentions = [], code = [] }: PersonSaidProps) {
  if (note && note.kind !== 'continue') {
    return <ChatLine mark="done">{savedLine(note.secrets.length + note.plain.length)}</ChatLine>
  }
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-1.5 self-end">
      <CodeTags pieces={code} className="justify-end" />
      <p className="max-w-full whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
        {note ? 'Continue' : <MentionText text={text} mentions={mentions} />}
      </p>
    </div>
  )
}

interface ChatTurnProps {
  turn: AssistantTurn
  /** The newest message: only it has buttons for what comes next. */
  latest: boolean
  /** What waits is decided on here: also when a later message wasn't taken. */
  decides: boolean
  /** The values it asked for that no later message says are saved. */
  asks: AssistantVariableAsk[]
  /** What it would change, and what the person decided about that. */
  proposals: AssistantProposal[]
  /** Its answer was written here just now, with what it did open or not. */
  justWritten?: { open: boolean }
}

/** One message and what came of it. */
export function ChatTurn({ turn, latest, decides, asks, proposals, justWritten }: ChatTurnProps) {
  const chat = useThisChat()
  const { place, workflowId, send, whereIs } = chat
  const chatId = chat.chatId!
  const { state, reason, actions } = turn
  const [opened, setOpened] = useState(justWritten?.open ?? false)
  const tests = actions.filter((action) => action.kind === 'test')
  const test = tests.at(-1)
  const tested = test && (test.status === 'done' || test.status === 'failed')
  const press = useAnswerAction(place.org, chatId)
  const setUndone = useSetUndone(place.org, chatId)
  const pressing = usePressing(chatId)
  const testStatus = useTestStatus(followedTest(test, latest, workflowId))
  const decisions = useDecisions(place.org, chatId, chat.saveFirst)
  const proposed = new Set(proposals.map((proposal) => proposal.workflowId))
  const undecided = proposals.some((proposal) => waitingOf(proposal).length > 0)
  const open = undecided && decides
  const pressFailed = Boolean(press.error ?? setUndone.error)

  function handleToggle() {
    setOpened(!opened)
  }

  function handleContinue() {
    void send('', { note: { kind: 'continue' } })
  }

  const changed = turn.changes.filter((changes) => !proposed.has(changes.workflowId))

  /** The buttons for what waits, and beside them the turn's own next step. */
  function renderDecide(next?: ReactNode, note?: string) {
    return (
      <DecideAll
        proposals={proposals}
        decisions={decisions}
        note={note}
        libraryChanged={turn.libraryChanged}
      >
        {next}
      </DecideAll>
    )
  }
  const decide = open ? renderDecide : null

  return (
    <article className="flex flex-col gap-4">
      <PersonSaid {...turn} />
      <AnswerRow
        mood={latest ? answerMood(turn, { pressing, pressFailed, testStatus }) : 'waiting'}
        still={!latest}
        bubble={state === 'running' && turn.changes.length === 0 && !turn.answer}
      >
        {turn.worked !== null && (
          <WorkedFor
            org={place.org}
            turnId={turn.id}
            seconds={turn.worked}
            open={opened}
            onToggle={handleToggle}
          />
        )}
        {changed.length > 0 && (
          <div className="flex flex-col gap-4">
            {changed.map((changes) => (
              <ChangesLine
                key={changes.workflowId}
                place={whereIs(changes.workflowId)}
                changes={changes}
                elsewhere={workflowId !== null && changes.workflowId !== workflowId}
              />
            ))}
          </div>
        )}
        {turn.answer && (
          <div className={justWritten && 'animate-in fade-in-0 duration-300'}>
            <AnswerText text={turn.answer} />
          </div>
        )}
        {state === 'running' && <WorkBubble line="Working" />}
        {proposals.map((proposal) => (
          <ProposedChanges
            key={proposal.workflowId}
            proposal={proposal}
            named={proposals.length > 1 || proposal.workflowId !== workflowId}
            open={open}
            decisions={decisions}
          />
        ))}
        {[...new Set(asks.map((ask) => ask.workflowId))].map((id) => (
          <NeededValues key={id} asks={asks.filter((ask) => ask.workflowId === id)} />
        ))}
        {latest && turn.needsAccount && (
          <Button asChild size="xs" className="self-start">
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
          <ChatProblem reason={reason} changed={changed.length > 0} onAgain={handleContinue} />
        )}
        {state === 'stopped' && <ChatLine mark="not">{stoppedLine(turn.changes)}</ChatLine>}
        {tested ? (
          <TestOutcome
            turn={turn}
            action={test}
            latest={latest}
            setUndone={setUndone}
            decide={decide}
            kept={keptOf(proposals)}
          />
        ) : (
          <WayOn
            turn={turn}
            latest={latest}
            press={press}
            setUndone={setUndone}
            decide={decide}
            kept={keptOf(proposals)}
            onContinue={handleContinue}
          />
        )}
      </AnswerRow>
    </article>
  )
}

/** The buttons for changes that wait, with one more beside them and a line under them. */
export type Decide = (next?: ReactNode, note?: string) => ReactNode

function WayOn({
  turn,
  latest,
  press,
  setUndone,
  decide,
  kept,
  onContinue,
}: {
  turn: AssistantTurn
  latest: boolean
  press: ReturnType<typeof useAnswerAction>
  setUndone: SetUndone
  decide: Decide | null
  kept: ReturnType<typeof keptOf>
  onContinue: () => void
}) {
  const { working, workflowId, onCanvas } = useThisChat()
  const test = turn.actions.filter((action) => action.kind === 'test').at(-1)

  function handleTest() {
    if (test!.workflowId === workflowId) showTestPanel(onCanvas)
    press.mutate({ action: test!, yes: true })
  }

  if (test?.status === 'working' || press.isPending) {
    return (
      <>
        <ChatLine mark="working">Testing</ChatLine>
        {decide?.()}
      </>
    )
  }
  if (latest && turn.state === 'stopped') {
    if (decide) {
      return decide(
        <Button type="button" size="xs" variant="outline" onClick={onContinue} disabled={working}>
          Continue
        </Button>,
      )
    }
    return (
      <NextStep turn={turn} setUndone={setUndone}>
        <Button type="button" size="xs" onClick={onContinue} disabled={working}>
          Continue
        </Button>
      </NextStep>
    )
  }
  if (!latest || test?.status !== 'waiting' || test.stale || kept === 'none')
    return decide ? decide() : <NextStep turn={turn} setUndone={setUndone} />
  const line = actionWords(test).line
  return (
    <>
      {press.error && (
        <ProblemCard
          title="Couldn’t run the test"
          line={failureLine(press.error, 'Try again in a moment.')}
        />
      )}
      {test.facts.input && <SentInput input={test.facts.input} />}
      {decide ? (
        decide(
          <Button type="button" size="xs" variant="outline" onClick={handleTest} disabled={working}>
            Test it
          </Button>,
          `${TESTS_PROPOSAL} ${line}`,
        )
      ) : (
        <NextStep turn={turn} setUndone={setUndone} note={line}>
          <Button type="button" size="xs" onClick={handleTest} disabled={working}>
            Test it
          </Button>
        </NextStep>
      )}
    </>
  )
}
