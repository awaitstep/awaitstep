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

/** Whether a provider has a way to ask a run's tracker to deliver now, either of the two. */
export function canFlush(provider: WorkflowProvider): boolean {
  return provider.tracksRuns ? !!provider.flushOwnRun : !!provider.flushRun
}

/**
 * Has a run's tracker ask its platform and deliver now, after a control button or while its page is open.
 * A provider whose own runtime holds the tracker is asked for the run, with nothing signed. Otherwise the
 * workflow's own Worker is called, signed with the token its deploy on that account was given, made again
 * here from what that deploy was (the token is stored nowhere). Never throws, and says nothing back: a
 * tracker that can't be reached (no public URL, a version since deleted, an older deploy's token) delivers
 * at its own pace. A function's Worker is never called: it has no tracker, and what answers at its URL
 * is its own code, which would take the request for a call.
 */
export async function flushTracker(
  deps: FlushDeps,
  provider: WorkflowProvider,
  of: {
    organizationId: string
    workflowId: string
    /** The workflow's kind: `script` is a function. */
    kind: string
    target: Pick<RunTrackerTarget, 'connectionId' | 'instanceId' | 'live' | 'reportKey'>
  },
): Promise<void> {
  const { reports } = deps
  const { connectionId, instanceId, live, reportKey } = of.target
  // The provider's own runtime holds the tracker: asked directly, with nothing to sign.
  if (provider.tracksRuns) {
    if (!provider.flushOwnRun || !connectionId) return
    try {
      await provider.flushOwnRun({
        organizationId: of.organizationId,
        workflowId: of.workflowId,
        instanceId,
      })
    } catch {
      // Nothing waits on it: the tracker's own delivery follows.
    }
    return
  }
  if (of.kind === 'script') return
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
