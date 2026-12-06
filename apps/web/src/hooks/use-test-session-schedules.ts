import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { actionToast, failureLine } from '../lib/action-toast'
import type { TestSession } from '../lib/api-client'
import { useApi } from '../contexts/api-client-context'
import { scheduleControl, scheduleWake, type ScheduleControl } from '../lib/ide/session-schedules'
import { testSessionKey } from './use-test-session'

export interface TestSessionSchedules {
  control: ScheduleControl | null
  busy: boolean
  /** Start schedule while off, Stop schedule while on. */
  toggle: () => Promise<void>
}

/** Start/Stop schedule for a running session whose code has schedules. */
export function useTestSessionSchedules(session: TestSession | null): TestSessionSchedules {
  const api = useApi()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const control = scheduleControl(session, now)
  const workflowId = session?.workflowId ?? null
  const schedules = session?.schedules ?? null

  // A timer, not derived state: the clock moves "Next run" on at each fire,
  // and the session is read again once its upcoming fires run out.
  useEffect(() => {
    const wake = scheduleWake(schedules, now)
    if (!workflowId || !wake) return
    const timer = setTimeout(() => {
      if (wake.refetch) {
        void queryClient.invalidateQueries({ queryKey: testSessionKey(workflowId) })
      }
      setNow(Date.now())
    }, wake.delay)
    return () => clearTimeout(timer)
  }, [workflowId, schedules, now, queryClient])

  async function toggle() {
    if (!session || !workflowId || !control || busy) return
    const stopping = control.running
    setBusy(true)
    try {
      const { session: updated } = stopping
        ? await api.stopTestSessionSchedules(session.id)
        : await api.startTestSessionSchedules(session.id)
      queryClient.setQueryData(testSessionKey(workflowId), updated)
      setNow(Date.now())
      actionToast.success(stopping ? 'Schedule stopped' : 'Schedule started')
    } catch (err) {
      actionToast.error(
        failureLine(err, stopping ? 'Couldn’t stop the schedule' : 'Couldn’t start the schedule'),
      )
      // A session that ended (410) or changed shows as it is now.
      void queryClient.invalidateQueries({ queryKey: testSessionKey(workflowId) })
    } finally {
      setBusy(false)
    }
  }

  return { control, busy, toggle }
}
