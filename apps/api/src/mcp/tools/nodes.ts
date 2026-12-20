import { z } from 'zod'
import { apiPath, apiResult, defineTool } from './tool.js'

export const listNodes = defineTool({
  name: 'list_nodes',
  description:
    'The built-in nodes and the ones this organization installed, one line each: id, name, category, description. Read the ones you place with get_node. Registry nodes not yet installed are listed in read_skill_file awaitstep-workflows references/registry-nodes.md.',
  input: {},
  effect: 'read',
  async run(_args, { callApi }) {
    return apiResult(await callApi('/api/node-catalog'))
  },
})

export const getNode = defineTool({
  name: 'get_node',
  description:
    'One node in full: its configSchema (what the node’s data may hold) and outputSchema (what later nodes can read from it).',
  input: {
    // A node id's own pattern; `templates` is the catalog's template route, not a node.
    nodeId: z
      .string()
      .regex(/^[a-z][a-z0-9_-]*$/, 'Not a node id')
      .max(128)
      .refine((id) => id !== 'templates', 'Not a node id')
      .describe('Node id, as list_nodes gives it'),
  },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(await callApi(apiPath('/api/nodes/:nodeId', { nodeId: args.nodeId }, {})))
  },
})
