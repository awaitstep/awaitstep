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
