import { ENV_VAR_NAME, globalEnvRefName } from '@awaitstep/ir'
import { z } from 'zod'
import { isSecretEnvVar } from '../../lib/workflow-records.js'
import {
  apiPath,
  apiResult,
  defineTool,
  idInput,
  jsonResult,
  placeInput,
  type CallApi,
} from './tool.js'

/** How many pages set_variable reads to find a name already set: variables at one place are few. */
const NAME_LOOKUP_PAGES = 10

const SECRET_NOTE =
  'A secret’s value is never shown back, to you or anyone: every answer masks it. Never ask for one; when the person gives you one and asks you to set it, set it with isSecret: true.'

interface Place {
  projectId?: string
  workspaceId?: string
}

/** The id of the variable named `name` at the addressed place, or null. */
async function variableIdByName(
  callApi: CallApi,
  place: Place,
  name: string,
): Promise<string | null> {
  let cursor: string | undefined
  for (let page = 0; page < NAME_LOOKUP_PAGES; page++) {
    const res = await callApi(apiPath('/api/env-vars', {}, place, { cursor, limit: 100 }))
    if (!res.ok) return null
    const body = (await res.json()) as {
      data: { id: string; name: string }[]
      nextCursor: string | null
    }
    const found = body.data.find((row) => row.name === name)
    if (found) return found.id
    if (!body.nextCursor) return null
    cursor = body.nextCursor
  }
  return null
}

export const listVariables = defineTool({
  name: 'list_variables',
  description: `List the variables set at a place (the workspace or project given, else where this connection was made): id, name, whether secret, and level. No value is shown: a plain one can still be a credential. ${SECRET_NOTE}`,
  input: {
    ...placeInput,
    cursor: z.string().max(512).optional().describe('nextCursor from the previous page'),
  },
  effect: 'read',
  async run(args, { callApi }) {
    const res = await callApi(apiPath('/api/env-vars', {}, args, { cursor: args.cursor }))
    if (!res.ok) return apiResult(res)
    // Names, secrecy and level: a plain value can still be a credential.
    const { data, nextCursor } = (await res.json()) as {
      data: (SharedVariable & { id: string })[]
      nextCursor: string | null
    }
    return jsonResult({
      data: data.map((v) => ({ id: v.id, name: v.name, isSecret: v.isSecret, level: v.level })),
      nextCursor,
    })
  },
})

interface WorkflowVariable {
  name: string
  value: string
  isSecret?: boolean
}

interface WorkflowRecord {
  projectId: string
  workspaceId: string
  envVars: string | null
}

interface SharedVariable {
  name: string
  isSecret: boolean
  level: string
}

/** The workflow's own variables as its record holds them (secrets masked), or none. */
function ownVariables(record: Pick<WorkflowRecord, 'envVars'>): WorkflowVariable[] {
  if (!record.envVars) return []
  try {
    const parsed: unknown = JSON.parse(record.envVars)
    return Array.isArray(parsed) ? (parsed as WorkflowVariable[]) : []
  } catch {
    return []
  }
}

async function readWorkflow(
  callApi: CallApi,
  id: string,
  place: Place,
): Promise<WorkflowRecord | Response> {
  const res = await callApi(apiPath('/api/workflows/:id', { id }, place))
  return res.ok ? ((await res.json()) as WorkflowRecord) : res
}

/**
 * The shared variables a workflow can reference, at its own workspace: names,
 * secrecy and level only. A plain value can still be a credential.
 */
async function sharedVariables(
  callApi: CallApi,
  workflow: WorkflowRecord,
): Promise<SharedVariable[] | Response> {
  const res = await callApi(
    apiPath(
      '/api/env-vars/resolved',
      {},
      { projectId: workflow.projectId, workspaceId: workflow.workspaceId },
    ),
  )
  if (!res.ok) return res
  const { data } = (await res.json()) as { data: SharedVariable[] }
  return data.map((v) => ({ name: v.name, isSecret: v.isSecret, level: v.level }))
}

/**
 * A workflow's own variables as an agent sees them: each name, and the shared
 * variable it references, or only that it holds a value of its own. A value
 * may be a credential even when not marked secret, so none is shown.
 */
export function ownVariableNames(record: Pick<WorkflowRecord, 'envVars'>) {
  return ownVariables(record).map((v) => {
    const reference = globalEnvRefName(v.value)
    return { name: v.name, ...(reference ? { references: reference } : { ownValue: true }) }
  })
}

export const listWorkflowVariables = defineTool({
  name: 'list_workflow_variables',
  description: `What a workflow's code can read as env.NAME. Its own variables, the only ones its worker gets: each references a shared variable or holds a value of its own (never shown). Then the shared variables it can reference, by name with their level; one reaches the code only once referenced (use_shared_variables). ${SECRET_NOTE}`,
  input: { id: idInput('Workflow id'), ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    const workflow = await readWorkflow(callApi, args.id, args)
    if (workflow instanceof Response) return apiResult(workflow)
    const shared = await sharedVariables(callApi, workflow)
    if (shared instanceof Response) return apiResult(shared)
    return jsonResult({ workflowVariables: ownVariableNames(workflow), shared })
  },
})

/**
 * What handing `names` to a workflow would do, and the record it was read
 * from; the API's refusal where it can't be read.
 */
export async function sharedVariablesToAdd(
  callApi: CallApi,
  args: Place & { id: string; names: readonly string[]; secrets?: readonly string[] },
) {
  const workflow = await readWorkflow(callApi, args.id, args)
  if (workflow instanceof Response) return workflow
  const shared = await sharedVariables(callApi, workflow)
  if (shared instanceof Response) return shared
  const current = ownVariables(workflow)
  const byName = new Map(current.map((v) => [v.name, v]))
  const sharedNames = new Set(shared.map((v) => v.name))
  const secretNames = new Set(shared.filter((v) => v.isSecret).map((v) => v.name))
  const agreed = new Set(args.secrets ?? [])
  const names = [...new Set(args.names)]
  const addable = names.filter((name) => !byName.has(name) && sharedNames.has(name))
  const answer = {
    added: addable.filter((name) => !secretNames.has(name) || agreed.has(name)),
    // A secret handed on reaches whatever the code returns: only with the person's yes.
    secretsNotAgreed: addable.filter((name) => secretNames.has(name) && !agreed.has(name)),
    alreadyReferenced: names.filter((name) => {
      const own = byName.get(name)
      return own !== undefined && globalEnvRefName(own.value) === name
    }),
    // Its own value (or another reference) wins: replacing it is the person's call.
    hasOwnValue: names.filter((name) => {
      const own = byName.get(name)
      return own !== undefined && globalEnvRefName(own.value) !== name
    }),
    notShared: names.filter((name) => !byName.has(name) && !sharedNames.has(name)),
  }
  return { workflow, current, answer }
}

/** The secrets a workflow's code can read, by name; the API's refusal where its variables can't be read. */
export async function secretsOf(
  callApi: CallApi,
  args: Place & { id: string },
): Promise<string[] | Response> {
  const workflow = await readWorkflow(callApi, args.id, args)
  if (workflow instanceof Response) return workflow
  const own = ownVariables(workflow)
  const references = own.some((v) => globalEnvRefName(v.value) !== null)
  const shared = references ? await sharedVariables(callApi, workflow) : []
  if (shared instanceof Response) return shared
  const secret = new Set(shared.filter((v) => v.isSecret).map((v) => v.name))
  return own
    .filter((v) => isSecretEnvVar(v) || secret.has(globalEnvRefName(v.value) ?? ''))
    .map((v) => v.name)
}

export const useSharedVariables = defineTool({
  name: 'use_shared_variables',
  description:
    'Hand shared variables to a workflow: adds each name to its own variables as a reference to the shared one, so its code reads env.NAME on the next deploy or test. A name the workflow already has is left as it is; a name no shared variable has is not added. A secret is added only when also listed in secrets, after the person said yes: its code can then read it, and so can anything that code returns.',
  input: {
    id: idInput('Workflow id'),
    ...placeInput,
    names: z
      .array(z.string().min(1).max(255).regex(ENV_VAR_NAME))
      .min(1)
      .max(50)
      .describe('Shared variable names, as list_workflow_variables shows them'),
    secrets: z
      .array(z.string().min(1).max(255).regex(ENV_VAR_NAME))
      .max(50)
      .optional()
      .describe('The secret ones among names the person agreed to hand to this workflow'),
  },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    const read = await sharedVariablesToAdd(callApi, args)
    if (read instanceof Response) return apiResult(read)
    const { workflow, current, answer } = read
    if (answer.added.length === 0) return jsonResult(answer)
    // Every variable goes back as read (a masked secret keeps its stored value,
    // and an old SECRET_ row gets the flag the write now asks for); the write
    // lands only while they are still what was read.
    const envVars = [
      ...current.map((v) => ({ ...v, isSecret: isSecretEnvVar(v) })),
      ...answer.added.map((name) => ({
        name,
        value: `{{global.env.${name}}}`,
        isSecret: isSecretEnvVar({ name }),
      })),
    ]
    const res = await callApi(apiPath('/api/workflows/:id', { id: args.id }, args), {
      method: 'PATCH',
      body: { envVars, envVarsBase: workflow.envVars ?? '' },
    })
    if (!res.ok) return apiResult(res)
    return jsonResult(answer)
  },
})

export const setVariable = defineTool({
  name: 'set_variable',
  description: `Set a variable at a place (the workspace or project given, else where this connection was made): adds it, or changes the value of the one with that name there. A workflow gets it only once it references it (use_shared_variables). ${SECRET_NOTE}`,
  input: {
    ...placeInput,
    name: z
      .string()
      .min(1)
      .max(255)
      .regex(ENV_VAR_NAME)
      .describe('Uppercase letters, digits and underscores, e.g. STRIPE_API_KEY'),
    value: z.string().min(1).max(10_000),
    isSecret: z
      .boolean()
      .optional()
      .describe(
        'Hide its value for good (keys, tokens, passwords). A new variable is not secret unless this is true; a change keeps what it was unless given',
      ),
  },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    const created = await callApi(apiPath('/api/env-vars', {}, args), {
      method: 'POST',
      body: { name: args.name, value: args.value, isSecret: args.isSecret ?? false },
    })
    if (created.status !== 409) return apiResult(created)
    // Already set here: change that one, never another level's.
    const id = await variableIdByName(callApi, args, args.name)
    if (!id) return apiResult(created)
    return apiResult(
      await callApi(apiPath('/api/env-vars/:id', { id }, args), {
        method: 'PATCH',
        body: {
          value: args.value,
          ...(args.isSecret !== undefined && { isSecret: args.isSecret }),
        },
      }),
    )
  },
})

export const deleteVariable = defineTool({
  name: 'delete_variable',
  description:
    'Delete a variable by its id (from list_variables), at the place it is set. A workflow that references it can’t deploy until it is set again (or set closer to it).',
  input: { id: idInput('Variable id, from list_variables'), ...placeInput },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/env-vars/:id', { id: args.id }, args), { method: 'DELETE' }),
    )
  },
})
