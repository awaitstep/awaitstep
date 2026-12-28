import type { AssistantAction, AssistantTurn } from '@awaitstep/ir'
import type { ReactNode } from 'react'
import type { keptOf } from '../../lib/assistant/proposals'
import { Button } from '../ui/button'
import { ChatLine } from './chat-line'
import { FollowedTest } from './followed-test'
import { NextStep, type SetUndone } from './next-step'
import { ProblemCard } from './problem-card'
import { useThisChat, type ChatState } from './use-chat'

interface TestOutcomeProps {
  turn: AssistantTurn
  action: AssistantAction
  /** The newest message: its test is the one the canvas shows. */
  latest: boolean
  setUndone: SetUndone
  /** The buttons for changes that still wait, with one more beside them; null without any. */
  decide: ((next?: ReactNode) => ReactNode) | null
  /** How much of what was tested is in the saved workflow, once that is decided. */
  kept: ReturnType<typeof keptOf>
}

/** The newest message's test, on the canvas it runs on: it can be followed there. */
export function followedTest(
  action: AssistantAction | undefined,
  latest: boolean,
  { workflowId, onCanvas }: Pick<ChatState, 'workflowId' | 'onCanvas'>,
) {
  const test = action?.result?.test
  if (!latest || !onCanvas || !workflowId || action?.workflowId !== workflowId) return null
  return test?.instanceId ? { workflowId, ...test, instanceId: test.instanceId } : null
}

/** How a test went, or goes: on the canvas's page it is followed to its end. */
export function TestOutcome(props: TestOutcomeProps) {
  const { action, latest, decide } = props
  const test = followedTest(action, latest, useThisChat())
  const settled = <SettledTest {...props} />
  if (!test) return settled
  return (
    <FollowedTest
      workflowId={test.workflowId}
      sessionId={test.sessionId}
      instanceId={test.instanceId}
      ended={test.done}
      settled={settled}
      below={decide?.()}
    >
      {(passed) => <TestEnd {...props} passed={passed} />}
    </FollowedTest>
  )
}

function SettledTest(props: TestOutcomeProps) {
  const { action, latest, decide } = props
  const { error, test } = action.result ?? {}
  if (test?.done && !error) {
    return latest ? (
      <TestEnd {...props} passed={test.passed} />
    ) : (
      <ChatLine mark={test.passed ? 'done' : 'not'}>
        {test.passed ? 'The test passed' : 'The test failed'}
      </ChatLine>
    )
  }
  return (
    <>
      {error ? (
        <ProblemCard title="Couldn’t run the test" line={error} />
      ) : (
        <ChatLine mark="done">Test started</ChatLine>
      )}
      {decide?.()}
    </>
  )
}

function TestEnd({
  turn,
  passed,
  setUndone,
  decide,
  kept,
}: TestOutcomeProps & { passed: boolean }) {
  const { send, working } = useThisChat()

  function handleDeploy() {
    void send('Deploy it')
  }

  function handleFix() {
    void send('The test failed. Fix it.')
  }

  function handleTestAgain() {
    void send('Test it')
  }

  function renderNext() {
    if (decide) {
      return decide(
        !passed && (
          <Button type="button" size="xs" variant="outline" onClick={handleFix} disabled={working}>
            Fix it
          </Button>
        ),
      )
    }
    // Nothing of what was tested is saved, or it is another workflow now.
    if (kept === 'none') return null
    if (kept === 'some') {
      return (
        <Button
          type="button"
          size="xs"
          className="self-start"
          onClick={handleTestAgain}
          disabled={working}
        >
          Test it
        </Button>
      )
    }
    return (
      <NextStep turn={turn} setUndone={setUndone}>
        <Button
          type="button"
          size="xs"
          onClick={passed ? handleDeploy : handleFix}
          disabled={working}
        >
          {passed ? 'Deploy it' : 'Fix it'}
        </Button>
      </NextStep>
    )
  }

  return (
    <>
      <ChatLine mark={passed ? 'done' : 'not'}>
        {passed ? 'The test passed' : 'The test failed'}
      </ChatLine>
      {renderNext()}
    </>
  )
}
