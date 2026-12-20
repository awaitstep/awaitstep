import { apiPath, apiResult, defineTool, idInput, placeInput } from './tool.js'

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
    'Deploy the workflow’s newest version (or versionId) to an account from list_deploy_targets. It replaces what is live there. Ask the person first.',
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
