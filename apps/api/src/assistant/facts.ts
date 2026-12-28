import {
  resolveRoles,
  workspaceCapabilities,
  type AssistantActionFacts,
  type AssistantActionKind,
  type WorkspaceCapability,
} from '@awaitstep/ir'
import type { DatabaseAdapter, WorkflowScope } from '@awaitstep/db'
import type { AssistantCaller } from '../lib/assistant-call.js'
import { parseOrgRole } from '../lib/org-role.js'
import { triggerSchedulesFromIr } from '../lib/schedule-config.js'

const NEEDS: Record<AssistantActionKind, WorkspaceCapability> = {
  deploy: 'deploy',
  run: 'run',
  test: 'edit',
  'take-down': 'deploy',
  delete: 'edit',
}

export interface ActionInput {
  id: string
  projectId?: string
  workspaceId?: string
  connectionId?: string
  versionId?: string
}

/** `input`: what the call is pinned to, so what the card says is what happens. */
type Facts = { facts: AssistantActionFacts; input?: Partial<ActionInput> } | { refused: string }

/**
 * The workflow, when this person may do `needs` to it right now, with their
 * own roles; else why not, in the words of the page that does the same.
 */
export async function workflowFor(
  db: DatabaseAdapter,
  person: Pick<AssistantCaller, 'userId' | 'organizationId'>,
  workflowId: string,
  needs: WorkspaceCapability,
): Promise<{ workflow: WorkflowScope } | { refused: string }> {
  const found = await db.getWorkflowForUser(person.userId, workflowId)
  if (found?.organizationId !== person.organizationId) return { refused: 'Not found' }
  const role = resolveRoles({
    orgRole: found.orgRole === null ? null : parseOrgRole(found.orgRole),
    projectGrant: found.projectGrant,
    workspaceGrant: found.workspaceGrant,
  }).workspaceRole
  if (!role) return { refused: 'Not found' }
  const can = workspaceCapabilities(role, {
    ownLock: false,
    lockedByProject: null,
    isLastWorkspace: false,
    sharedInUse: false,
  })[needs]
  return can.allowed ? { workflow: found.workflow } : { refused: can.reason ?? 'Forbidden' }
}

/**
 * What a card says of what the model asked for, read from the database: the
 * names, the version and the account. Refused where the person could not do
 * it themselves, or it could not be done at all, so no card asks in vain.
 */
export async function actionFacts(
  db: DatabaseAdapter,
  caller: AssistantCaller,
  kind: AssistantActionKind,
  input: ActionInput,
): Promise<Facts> {
  const found = await workflowFor(db, caller, input.id, NEEDS[kind])
  if ('refused' in found) return found
  const { workflow } = found
  if (workflow.projectId !== caller.projectId) return { refused: 'Not found' }

  const base = { workflowName: workflow.name, isFunction: workflow.kind === 'script' }
  switch (kind) {
    case 'deploy': {
      const [version, accounts] = await Promise.all([
        input.versionId
          ? db.getWorkflowVersion(workflow.id, input.versionId)
          : db.getLatestVersion(workflow.id),
        db.listDeployTargets(workflow.projectId, workflow.workspaceId),
      ])
      if (!version) return { refused: 'There is no version to deploy: save the workflow first.' }
      const account = accounts.find((row) => row.id === input.connectionId)
      if (!account) return { refused: 'No such account: use one from list_deploy_targets.' }
      return {
        facts: {
          ...base,
          version: version.version,
          account: account.name,
          scheduled: triggerSchedulesFromIr(version.ir).length > 0,
        },
        input: { versionId: version.id },
      }
    }
    case 'take-down': {
      const live = await db.listLiveDeployments(workflow.id)
      const account = live.find((row) => row.id === input.connectionId)
      if (!account) return { refused: 'It is not deployed on that account.' }
      return { facts: { ...base, account: account.name } }
    }
    case 'delete': {
      const removal = await db.getItemRemoval(workflow.id, { userId: caller.userId })
      if (!removal) return { refused: 'Not found' }
      if (removal.deployed) {
        return { refused: 'It is still deployed. Take it down from every account first.' }
      }
      return { facts: { ...base, versions: removal.versions, runs: removal.runs } }
    }
    case 'run': {
      const live = await db.listLiveDeployments(workflow.id)
      if (live.length === 0) return { refused: 'It is not deployed yet: test it, or deploy it.' }
      return { facts: base }
    }
    case 'test': {
      if (!(await db.getLatestGraph(workflow.id))) {
        return { refused: 'There is nothing to test: save the workflow first.' }
      }
      return { facts: base }
    }
  }
}
