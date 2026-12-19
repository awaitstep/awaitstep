import { z } from 'zod'
import { apiResult, defineTool, placeInput, placeQuery } from './tool.js'

export const listWorkflows = defineTool({
  name: 'list_workflows',
  description: 'List the workflows (or scripts) this connection can read.',
  input: {
    ...placeInput,
    kind: z.enum(['workflow', 'script']).optional().describe('Only workflows, or only scripts'),
  },
  readOnly: true,
  async run(args, { callApi }) {
    const query = placeQuery(args)
    if (args.kind) query.set('kind', args.kind)
    const search = query.size > 0 ? `?${query}` : ''
    return apiResult(await callApi(`/api/workflows${search}`))
  },
})

export const getWorkflow = defineTool({
  name: 'get_workflow',
  description: 'Read one workflow by its id, as list_workflows gives it.',
  input: { id: z.string().min(1), ...placeInput },
  readOnly: true,
  async run(args, { callApi }) {
    const query = placeQuery(args)
    const search = query.size > 0 ? `?${query}` : ''
    return apiResult(await callApi(`/api/workflows/${encodeURIComponent(args.id)}${search}`))
  },
})
