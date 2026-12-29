import {
  resolveRoles,
  workspaceCapabilities,
  type AssistantActionFacts,
  type AssistantActionKind,
  type WorkspaceCapability,
} from '@awaitstep/ir'
import { sendEventBody } from '@awaitstep/codegen'
import type { DatabaseAdapter, LibraryUsages, WorkflowScope } from '@awaitstep/db'
import type { AssistantCaller } from '../lib/assistant-call.js'
import { UNSEEN, withoutUnseen } from '../lib/unseen.js'
import { changedFiles } from './library-changes.js'
import type { libraryItemRecord } from '../lib/library-records.js'
import { parseOrgRole } from '../lib/org-role.js'
import { triggerSchedulesFromIr } from '../lib/schedule-config.js'
import { apiPath, type CallApi } from '../mcp/tools/tool.js'
import { secretsOf, sharedVariablesToAdd } from '../mcp/tools/variables.js'

/** What is asked of a workflow: a publish and an install have checks of their own. */
export type WorkflowActionKind = Exclude<AssistantActionKind, 'publish' | 'install'>

const NEEDS: Record<WorkflowActionKind, WorkspaceCapability> = {
  deploy: 'deploy',
  run: 'run',
  test: 'edit',
  'take-down': 'deploy',
  delete: 'edit',
  variables: 'edit',
}

export interface ActionInput {
  id: string
  projectId?: string
  workspaceId?: string
  connectionId?: string
  versionId?: string
  /** The account a run is on. */
  account?: string
  /** What a run is sent; a test's is its `payload`. */
  input?: Record<string, unknown>
  payload?: Record<string, unknown>
  names?: string[]
  secrets?: string[]
  /** The marketplace nodes an install is of. */
  nodeIds?: string[]
}

/** `input`: what the call is pinned to, so what the card says is what happens. */
export type Facts =
  { facts: AssistantActionFacts; input?: Partial<ActionInput> } | { refused: string }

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

/** The most characters of an input a card asks someone to read. */
const INPUT_MAX = 20_000

/** Facts as a card shows them: every name as it reads. The input has its unseen characters spelled out. */
export function shownFacts({ input, ...facts }: AssistantActionFacts): AssistantActionFacts {
  const clean = JSON.parse(JSON.stringify(facts), (_key, value: unknown) =>
    typeof value === 'string' ? withoutUnseen(value) : value,
  ) as AssistantActionFacts
  return { ...clean, ...(input !== undefined && { input }) }
}

/** What a run or test is sent, for its card to show whole; refused where a yes to it would be a yes to something else. */
function shownInput(
  input: Record<string, unknown> | undefined,
  isFunction: boolean,
): { input?: string } | { refused: string } {
  if (!input || Object.keys(input).length === 0) return {}
  if (!isFunction && sendEventBody(input)) {
    return { refused: 'That sends an event to a run that waits. Only the person does that.' }
  }
  const text = JSON.stringify(input, null, 2).replace(UNSEEN, (c) =>
    [...Array(c.length).keys()]
      .map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`)
      .join(''),
  )
  return text.length > INPUT_MAX
    ? { refused: 'That input is too long for the person to read first. Use a shorter one.' }
    : { input: text }
}

/** The same for publishing a Library item, checked as publishing checks it. */
export async function publishFacts(
  callApi: CallApi,
  input: ActionInput,
  /** The message's. */
  workspaceId: string | null,
): Promise<Facts> {
  const ids = { id: input.id }
  const [itemRes, checkRes, usedRes] = await Promise.all([
    callApi(apiPath('/api/library/items/:id', ids, input)),
    callApi(apiPath('/api/library/items/:id/check', ids, input), { method: 'POST' }),
    callApi(apiPath('/api/library/items/:id/usages', ids, input)),
  ])
  if (!itemRes.ok || !checkRes.ok || !usedRes.ok) return { refused: 'Not found' }
  const item = (await itemRes.json()) as ReturnType<typeof libraryItemRecord>
  const { edit } = item.viewerCan
  const ofProject = item.owner.kind === 'project'
  if (!edit.allowed) return { refused: edit.reason ?? 'Forbidden' }
  const check = (await checkRes.json()) as { version: string | null; problems: unknown[] }
  if (check.version === null || check.problems.length > 0) {
    return { refused: `Fix these problems first: ${JSON.stringify(check)}` }
  }
  const [{ usedBy }, changed] = await Promise.all([
    usedRes.json() as Promise<LibraryUsages>,
    changedFiles(callApi, item, check.version, input),
  ])
  return {
    facts: {
      name: item.name,
      isFunction: false,
      publishes: check.version,
      changed,
      ...(item.latestVersion && { since: item.latestVersion }),
      ...((ofProject || item.owner.id === workspaceId) && { code: { item: item.id, ofProject } }),
      usedBy: usedBy.visible.length + usedBy.hiddenCount,
    },
  }
}

/**
 * What a card says of what the model asked for, read from the database: the
 * names, the version and the account. Refused where the person could not do
 * it themselves, or it could not be done at all, so no card asks in vain.
 */
export async function actionFacts(
  db: DatabaseAdapter,
  caller: AssistantCaller,
  kind: WorkflowActionKind,
  input: ActionInput,
  callApi: CallApi,
): Promise<Facts> {
  const found = await workflowFor(db, caller, input.id, NEEDS[kind])
  if ('refused' in found) return found
  const { workflow } = found
  if (workflow.projectId !== caller.projectId) return { refused: 'Not found' }

  const base = { name: workflow.name, isFunction: workflow.kind === 'script' }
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
      if (!input.account && live.length > 1) {
        return { refused: 'It is live on several accounts: name one of list_deploy_targets.' }
      }
      const account = input.account ? live.find((row) => row.id === input.account) : live[0]
      if (!account) return { refused: 'It is not deployed on that account.' }
      const sent = shownInput(input.input, base.isFunction)
      if ('refused' in sent) return sent
      return { facts: { ...base, account: account.name, ...sent }, input: { account: account.id } }
    }
    case 'test': {
      if (!(await db.getLatestGraph(workflow.id))) {
        return { refused: 'There is nothing to test: save the workflow first.' }
      }
      const sent = shownInput(input.payload, base.isFunction)
      if ('refused' in sent) return sent
      const secrets = await secretsOf(callApi, input)
      if (secrets instanceof Response) return { refused: 'Its variables can’t be read.' }
      return { facts: { ...base, ...sent, ...(secrets.length > 0 && { secrets }) } }
    }
    case 'variables': {
      const read = await sharedVariablesToAdd(callApi, { ...input, names: input.names ?? [] })
      if (read instanceof Response) return { refused: 'Its variables can’t be read.' }
      const { added, secretsNotAgreed, ...rest } = read.answer
      const secrets = [...secretsNotAgreed, ...added.filter((n) => input.secrets?.includes(n))]
      const names = [...added.filter((name) => !secrets.includes(name)), ...secrets]
      if (names.length === 0) return { refused: `Nothing to add: ${JSON.stringify(rest)}` }
      const variables = names.map((name) => ({ name, secret: secrets.includes(name) }))
      // Which are secret is ours to say, not the model's: the card names them as such.
      return { facts: { ...base, variables }, input: { names, secrets } }
    }
  }
}
