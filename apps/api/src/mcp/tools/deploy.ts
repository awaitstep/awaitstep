import { z } from 'zod'
import {
  apiPath,
  apiResult,
  defineTool,
  idInput,
  jsonResult,
  placeInput,
  refusedResult,
} from './tool.js'

const workflowId = idInput('Workflow id')

export const listDeployTargets = defineTool({
  name: 'list_deploy_targets',
  description:
    'Where this workflow can deploy, with what is live on each. With none, the person sets one up in the dashboard first.',
  input: { id: workflowId, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/workflows/:id/deploy-connections', { id: args.id }, args)),
    )
  },
})

export const getDeployPreview = defineTool({
  name: 'get_deploy_preview',
  description:
    'What deploying the saved version to this account would set, cron schedules included (from the Trigger node), and the account’s deploy settings, binding mappings among them. The Trigger node’s own schedules are in get_workflow_graph.',
  input: {
    id: workflowId,
    ...placeInput,
    connectionId: idInput('Account, from list_deploy_targets'),
  },
  effect: 'read',
  async run(args, { callApi }) {
    const ids = { id: args.id, connectionId: args.connectionId }
    const res = await callApi(apiPath('/api/workflows/:id/deploy-config/:connectionId', ids, args))
    if (!res.ok) return apiResult(res)
    const settings = (await res.json()) as Record<string, unknown>
    // How the dashboard draws its settings form: nothing an agent reads.
    delete settings.uiSchema
    return jsonResult(settings)
  },
})

/**
 * One word of a mapping, as an agent may send it: printable ASCII with no
 * space, comma or `=`. A settings save is recorded as `NAME=resource, …`, and
 * an agent can be steered by what it reads, so a value that could pass for
 * another pair or another line of that record is refused here. No name, id
 * or resource name of a real binding has one.
 */
const plainWord = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[\x21-\x2B\x2D-\x3C\x3E-\x7E]+$/, 'No spaces, commas or = signs')

export const NEEDS_ONE_RESOURCE =
  'Pass either resourceId or resourceName, not both: the one the binding’s kind is mapped by.'

export const mapBinding = defineTool({
  name: 'map_binding',
  description:
    'Point one binding the workflow declares (a key-value store, a database, a bucket, a queue) at the real resource on one account (connectionId from list_deploy_targets). Only that binding’s mapping changes: the account’s other mappings and deploy settings stay as they are. The next deploy there uses it; what is live is not touched. Take the id or name from the person, never guess or invent one: this connection can’t list an account’s resources. check_workflow’s requirements name the bindings and their kinds, and the awaitstep-bindings skill says which kinds are mapped by id and which by name. A kind other than the declared one is refused by the deploy. get_deploy_preview shows the mappings saved.',
  input: {
    id: workflowId,
    ...placeInput,
    connectionId: idInput('Account the mapping is for, from list_deploy_targets'),
    name: plainWord(128)
      // The API's parser drops this one key: the save would answer 200 with nothing saved.
      .refine((name) => name !== '__proto__', 'Not a binding name')
      .describe('The binding’s name as the workflow declares it'),
    kind: plainWord(64).describe('The kind the workflow declares for it'),
    resourceId: plainWord(256)
      .optional()
      .describe('The resource’s id on the account, for a kind mapped by id'),
    resourceName: plainWord(256)
      .optional()
      .describe('The resource’s name on the account, for a kind mapped by name'),
  },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    // A mapping with neither points at nothing; with both, one would be ignored.
    if ((args.resourceId === undefined) === (args.resourceName === undefined)) {
      return refusedResult(NEEDS_ONE_RESOURCE)
    }
    const mapping = {
      kind: args.kind,
      ...(args.resourceId !== undefined && { resourceId: args.resourceId }),
      ...(args.resourceName !== undefined && { resourceName: args.resourceName }),
    }
    const ids = { id: args.id, connectionId: args.connectionId }
    // The API merges `bindings` by name and keeps every other setting.
    return apiResult(
      await callApi(apiPath('/api/workflows/:id/deploy-config/:connectionId', ids, args), {
        method: 'PUT',
        body: { config: { bindings: { [args.name]: mapping } } },
      }),
    )
  },
})

export const takeDownWorkflow = defineTool({
  name: 'take_down_workflow',
  description:
    'Take the workflow down from one account (connectionId from list_deploy_targets, where it is live): its Worker is removed there and runs stop. It stays deployed on other accounts. Refused while the version live there is locked; only a person can unlock it, in the dashboard. An HTTP 500 is the provider’s error: the Worker is still live there. An HTTP 422 means the account’s saved credentials can’t be read: the person adds its token again, or removes the deployment in the dashboard. Ask the person first.',
  input: {
    id: workflowId,
    ...placeInput,
    connectionId: idInput('Account to take it down from, from list_deploy_targets'),
  },
  effect: 'external',
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/workflows/:id/takedown', { id: args.id }, args), {
        method: 'POST',
        body: { connectionId: args.connectionId },
      }),
    )
  },
})

export const deployWorkflow = defineTool({
  name: 'deploy_workflow',
  description:
    'Deploy the workflow’s newest version (or versionId) to an account from list_deploy_targets. It replaces what is live there. Ask the person first. With no versionId, project file changes not yet in a version are saved into one first (a new one if the newest already went out; warnings says so), when this connection may also write workflows; otherwise the newest version goes out as it was saved. With a versionId, that version goes out as it was saved.',
  input: {
    id: workflowId,
    ...placeInput,
    connectionId: idInput('Account to deploy to, from list_deploy_targets'),
    versionId: idInput('A version other than the newest').optional(),
  },
  effect: 'external',
  async run(args, { callApi }) {
    const body = {
      connectionId: args.connectionId,
      ...(args.versionId && { versionId: args.versionId }),
    }
    return apiResult(
      await callApi(apiPath('/api/workflows/:id/deploy', { id: args.id }, args), {
        method: 'POST',
        body,
      }),
    )
  },
})
