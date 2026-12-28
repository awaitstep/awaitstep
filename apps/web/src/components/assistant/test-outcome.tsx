import type { AssistantAction, AssistantTurn } from '@awaitstep/ir'
import { Button } from '../ui/button'
import { ChatLine } from './chat-line'
import { FollowedTest } from './followed-test'
import { NextStep } from './next-step'
import { ProblemCard } from './problem-card'
import { useThisChat } from './use-chat'

interface TestOutcomeProps {
  turn: AssistantTurn
  action: AssistantAction
  /** The newest message: its test is the one the canvas shows. */
  latest: boolean
}

/** How a test went, or goes: on the canvas's page it is followed to its end. */
export function TestOutcome({ turn, action, latest }: TestOutcomeProps) {
  const { workflowId } = useThisChat()
  const test = action.result?.test
  const settled = <SettledTest turn={turn} action={action} latest={latest} />
  if (!latest || !test?.instanceId || !workflowId || action.workflowId !== workflowId)
    return settled
  return (
    <FollowedTest
      workflowId={workflowId}
      sessionId={test.sessionId}
      instanceId={test.instanceId}
      ended={test.done}
      settled={settled}
    >
      {(passed) => <TestEnd turn={turn} passed={passed} />}
    </FollowedTest>
  )
}

function SettledTest({ turn, action, latest }: TestOutcomeProps) {
  const { error, test } = action.result ?? {}
  if (test?.done && !error) {
    return latest ? (
      <TestEnd turn={turn} passed={test.passed} />
    ) : (
      <ChatLine mark={test.passed ? 'done' : 'not'}>
        {test.passed ? 'The test passed' : 'The test failed'}
      </ChatLine>
    )
  }
  if (error) return <ProblemCard title="Couldn’t run the test" line={error} />
  return <ChatLine mark="done">Test started</ChatLine>
}

function TestEnd({ turn, passed }: { turn: AssistantTurn; passed: boolean }) {
  const { send, working } = useThisChat()

  function handleDeploy() {
    void send('Deploy it')
  }

  function handleFix() {
    void send('The test failed. Fix it.')
  }

  return (
    <>
      <ChatLine mark={passed ? 'done' : 'not'}>
        {passed ? 'The test passed' : 'The test failed'}
      </ChatLine>
      <NextStep turn={turn}>
        <Button type="button" onClick={passed ? handleDeploy : handleFix} disabled={working}>
          {passed ? 'Deploy it' : 'Fix it'}
        </Button>
      </NextStep>
    </>
  )
}
