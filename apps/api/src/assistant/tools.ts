import type { AssistantActionKind } from '@awaitstep/ir'
import { ENV_VAR_NAME } from '@awaitstep/ir'
import { z } from 'zod'
import { MCP_TOOLS } from '../mcp/tools/index.js'
import { apiPath, defineTool, idInput, jsonResult, refusedResult } from '../mcp/tools/tool.js'
import type { McpTool } from '../mcp/tools/tool.js'
import { installNodes } from './install-nodes.js'
import type { ModelTool } from './model/types.js'

/** The tools whose work waits for the person's press, by what their card asks. */
export const WAITING_TOOLS: Readonly<Record<string, AssistantActionKind>> = {
  deploy_workflow: 'deploy',
  run_workflow: 'run',
  test_workflow: 'test',
  take_down_workflow: 'take-down',
  delete_workflow: 'delete',
  use_shared_variables: 'variables',
  publish_library_item: 'publish',
  install_nodes: 'install',
}

/** Left out: what a person sets with their own hands, deletes for good, or connects an agent app with. */
const LEFT_OUT = new Set([
  'whoami',
  // A value typed in the chat would be sent to the model: ask_for_secret has a field of its own.
  'set_variable',
  'delete_variable',
  'delete_library_file',
  'delete_library_item',
])

export const ASK_FOR_SECRET = 'ask_for_secret'

export const askForSecret = defineTool({
  name: ASK_FOR_SECRET,
  description:
    'Show the person a field to type one secret into (an API key, a token), for a workflow whose code needs it. It is saved in Variables and never shown to you. Use it for each secret that list_workflow_variables does not list; then end your answer. Once it is saved you are told, and you hand it to the workflow with use_shared_variables.',
  input: {
    workflowId: idInput('The workflow that needs it'),
    name: z
      .string()
      .min(1)
      .max(255)
      .regex(ENV_VAR_NAME)
      .describe('Uppercase letters, digits and underscores, e.g. RESEND_API_KEY'),
  },
  effect: 'read',
  async run(args, { callApi }) {
    const res = await callApi(apiPath('/api/workflows/:id', { id: args.workflowId }, {}))
    if (!res.ok) return refusedResult('No such workflow.')
    const { name, workspaceId } = (await res.json()) as { name: string; workspaceId: string }
    return jsonResult({
      asked: args.name,
      workflowName: name,
      workspaceId,
      note: 'The person sees the field. End your answer.',
    })
  },
})

/**
 * The tools the Assistant gets of `tools`: those that act outside AwaitStep
 * are left out unless a card can ask for them.
 */
export function assistantTools(tools: readonly McpTool[] = MCP_TOOLS): readonly McpTool[] {
  const offered = tools.filter(
    (tool) =>
      !LEFT_OUT.has(tool.name) &&
      (tool.effect !== 'external' || Object.hasOwn(WAITING_TOOLS, tool.name)),
  )
  return [...offered, askForSecret as unknown as McpTool, installNodes as unknown as McpTool]
}

/** A tool as a model is told of it. */
export function modelTool(tool: McpTool): ModelTool {
  const { $schema: _schema, ...input } = z.toJSONSchema(z.object(tool.input), { io: 'input' })
  return { name: tool.name, description: tool.description, input }
}
