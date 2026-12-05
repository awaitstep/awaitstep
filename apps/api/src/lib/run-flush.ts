import type { WorkflowProvider } from '@awaitstep/codegen'
import type { RunTrackerTarget } from '@awaitstep/db'
import type { RunReports } from './run-reports.js'
import { signReportToken } from './run-report-token.js'
import { urlToCall } from './run-start.js'

export interface FlushDeps {
  reports: RunReports | undefined
  /** The fetch the server may call hosts a user named with. */
  publicFetch: typeof fetch | undefined
}

/**
 * Has a run's tracker ask its platform and deliver now, after a control button or while its page is open:
 * the call is signed with the
 * token the workflow's deploy on that account was given, made again here from what that deploy was (the
 * token is stored nowhere). Never throws, and says nothing back: a tracker that can't be reached (no public
 * URL, a version since deleted, an older deploy's token) delivers at its own pace.
 */
export async function flushTracker(
  deps: FlushDeps,
  provider: WorkflowProvider,
  of: {
    organizationId: string
    workflowId: string
    target: Pick<RunTrackerTarget, 'connectionId' | 'instanceId' | 'live' | 'reportKey'>
  },
): Promise<void> {
  const { reports } = deps
  const { connectionId, instanceId, live, reportKey } = of.target
  // The token names the version that was deployed: without it (the version deleted since) none can be made.
  if (!provider.flushRun || !reports || !connectionId || !reportKey) return
  if (!live.versionId || live.versionNumber === null) return
  try {
    const url = urlToCall(provider, live.serviceUrl, live.settings)
    if (!url) return
    const token = await signReportToken(reports.secret, {
      organizationId: of.organizationId,
      workflowId: of.workflowId,
      connectionId,
      versionId: live.versionId,
      versionNumber: live.versionNumber,
      key: reportKey,
    })
    await provider.flushRun({ url, instanceId, token }, deps.publicFetch)
  } catch {
    // Nothing waits on it: the tracker's own delivery follows.
  }
}
