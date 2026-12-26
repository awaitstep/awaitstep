import type { DatabaseAdapter, WorkflowPlace } from '@awaitstep/db'
import { alertErrorLine, alertFailureGroup, runFailureGroupKey } from '@awaitstep/ir'
import type { AppEmails } from '../types.js'
import type { AlertLinks, RaiseAlert } from './alerts/index.js'
import { redactText } from './log-redaction.js'
import { emailEach, sendNotice } from './notify.js'

/** The workflow or function that failed, and where it lives. */
export interface FailedItem {
  place: WorkflowPlace
  workflowId: string
  workflowName: string
  /** The run or call that failed; absent for a call that was counted and not recorded. */
  runId?: string
  /** A call to a function, with what went wrong: told as a failed call, not a run. */
  call?: { errorMessage: string }
  /** What a workflow run said went wrong, when it said. */
  errorMessage?: string
}

/**
 * A run or a function call failed: its workflow's creator and its workspace's
 * admins hear of it, failures of one workflow folding into one row an hour.
 * Only a new row is emailed, so a flapping workflow mails each person at most
 * once an hour. The organization's channels hear of the first in an hour too,
 * beside the Inbox: neither waits for the other, nor fails with it.
 */
export async function tellRunFailed(
  db: DatabaseAdapter,
  item: FailedItem,
  step: string | null,
  emails: AppEmails | undefined,
  alerting?: FailureAlerting,
): Promise<void> {
  if (!item.place.organizationId) return
  const now = new Date()
  await Promise.all([
    tellWatchers(db, item, step, emails, now),
    alerting && tellChannels(db, item, step, alerting, now),
  ])
}

/** How a failure reaches the organization's channels, with links to its run. */
export interface FailureAlerting {
  raise: RaiseAlert
  links: Pick<AlertLinks, 'run' | 'runs'>
}

async function tellChannels(
  db: DatabaseAdapter,
  item: FailedItem,
  step: string | null,
  { raise, links }: FailureAlerting,
  now: Date,
): Promise<void> {
  const { place, workflowId, runId } = item
  const { orgSlug, projectSlug, workspaceSlug } = place
  const slugs = orgSlug && projectSlug && workspaceSlug && { orgSlug, projectSlug, workspaceSlug }
  const kind = item.call ? 'call.failed' : 'run.failed'
  const error = item.call?.errorMessage ?? item.errorMessage
  await raise(db, {
    kind,
    organizationId: place.organizationId!,
    groupKey: alertFailureGroup(kind, workflowId, now),
    facts: {
      project: place.projectName ?? undefined,
      workspace: place.workspaceName ?? undefined,
      workflow: item.workflowName,
      step: step ?? undefined,
      // Redacted before it is cut, or half a secret could be left at the end.
      error: error && alertErrorLine(redactText(error)),
      runId,
      ...(slugs &&
        (runId
          ? { url: links.run(slugs, workflowId, runId) }
          : { url: links.runs(slugs, workflowId), list: true })),
    },
  })
}

async function tellWatchers(
  db: DatabaseAdapter,
  item: FailedItem,
  step: string | null,
  emails: AppEmails | undefined,
  now: Date,
): Promise<void> {
  const { place } = item
  if (!place.organizationId) return
  const reached = await sendNotice(
    db,
    {
      event: 'run.failed',
      organizationId: place.organizationId,
      projectId: place.projectId,
      workspaceId: place.workspaceId,
      groupKey: runFailureGroupKey(item.workflowId, now),
      meta: {
        workflow: item.workflowName,
        ...(step && { step }),
        ...(item.call && { call: true }),
      },
      recipients: { workflowWatchers: { workflowId: item.workflowId } },
      onRepeat: 'fold',
    },
    now,
  )
  if (!emails || !place.orgSlug || !place.projectSlug || !place.workspaceSlug) return
  const slugs = { org: place.orgSlug, project: place.projectSlug, workspace: place.workspaceSlug }
  const url = emails.runsUrl(slugs)
  // What a workflow throws can quote a request or an answer, credentials included.
  const errorMessage = item.call?.errorMessage ?? item.errorMessage
  const placeName = [place.projectName, place.workspaceName].filter(Boolean).join(' · ')
  await emailEach(
    reached.filter((to) => to.count === 1),
    (to) =>
      emails.sendRunFailed({
        to: to.email,
        url,
        workflowName: item.workflowName,
        stepName: step,
        placeName,
        projectName: place.projectName || undefined,
        workspaceName: place.workspaceName || undefined,
        ...(item.call && { call: true }),
        ...(errorMessage && { errorMessage: redactText(errorMessage) }),
        workflowUrl: emails.workflowUrl(slugs, item.workflowId),
      }),
  )
}
