import type { ReactNode } from 'react'
import { useFollowedTest } from '../../hooks/use-followed-test'
import { Button } from '../ui/button'
import { ChatLine } from './chat-line'

interface FollowedTestProps {
  workflowId: string
  sessionId: string
  instanceId: string
  /** It had ended when the answer was read. */
  ended: boolean
  /** What is known of it without its session. */
  settled: ReactNode
  /** Under it while it goes on. */
  below?: ReactNode
  children: (passed: boolean) => ReactNode
}

/** A test run beside its canvas: its steps show on the nodes, and an event it waits for can be sent. */
export function FollowedTest({ children, ended, settled, below, ...test }: FollowedTestProps) {
  const { status, waitsFor, sendEvent, sending } = useFollowedTest(test)

  function handleSend() {
    void sendEvent()
  }

  if (ended || status === null) return settled
  if (status === 'complete') return children(true)
  if (status === 'errored' || status === 'terminated') return children(false)
  if (waitsFor === null) {
    return (
      <>
        <ChatLine mark="working">Testing</ChatLine>
        {below}
      </>
    )
  }
  return (
    <>
      <ChatLine mark="working">Waiting for {waitsFor}</ChatLine>
      <Button type="button" size="xs" className="self-start" onClick={handleSend} loading={sending}>
        Send test event
      </Button>
      {below}
    </>
  )
}
