import type { ReactNode } from 'react'
import { useFollowedTest } from '../../hooks/use-followed-test'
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

/** A test run beside its workflow: the Test panel has its steps, and sends it an event it waits for. */
export function FollowedTest({ children, ended, settled, below, ...test }: FollowedTestProps) {
  const { status, waitsFor } = useFollowedTest(test)

  if (ended || status === null) return settled
  if (status === 'complete') return children(true)
  if (status === 'errored' || status === 'terminated') return children(false)
  return (
    <>
      <ChatLine mark="working">
        {waitsFor === null ? 'Testing' : `Waiting for ${waitsFor}. Send it in the Test panel.`}
      </ChatLine>
      {below}
    </>
  )
}
