import type { AssistantActionKind } from '@awaitstep/ir'
import { ENV_VAR_NAME } from '@awaitstep/ir'
import { z } from 'zod'
import { MCP_TOOLS } from '../mcp/tools/index.js'
import { readSkill, skillPage } from '../mcp/tools/skills.js'
import {
  apiPath,
  defineTool,
  idInput,
  jsonResult,
  refusedResult,
  textResult,
} from '../mcp/tools/tool.js'
import type { McpTool, ToolContext } from '../mcp/tools/tool.js'
import { createWorkflow } from '../mcp/tools/workflows.js'
import { installNodes } from './install-nodes.js'
import type { ModelTool } from './model/types.js'
import { namesASecret } from './variable-names.js'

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
  // It changes what the next deploy reaches, and the dashboard shows the account's own resources to pick from.
  'map_binding',
  // The person saves a value, in the variables ask_for_secret or ask_for_variable opens.
  'set_variable',
  'delete_variable',
  'delete_library_file',
  'delete_library_item',
])

export const ASK_FOR_SECRET = 'ask_for_secret'
export const ASK_FOR_VARIABLE = 'ask_for_variable'

const variableName = z
  .string()
  .min(1)
  .max(255)
  .regex(ENV_VAR_NAME)
  .refine(
    (name) => !name.startsWith('SECRET_'),
    'Leave SECRET_ off the name, here and where the code reads it: it is no part of a name',
  )

export const askForSecret = defineTool({
  name: ASK_FOR_SECRET,
  description:
    'Ask the person for one secret (an API key, a token) that a workflow’s code needs. The page opens that workflow’s variables with the name filled in: they type the value there, and it is never shown to you. Save the graph that reads it first. Call it for each secret that list_workflow_variables does not list; then end your answer. Once all of them are saved you are told, and the workflow has them.',
  input: {
    workflowId: idInput('The workflow that needs it'),
    name: variableName.describe(
      'Uppercase letters, digits and underscores, e.g. RESEND_API_KEY; without SECRET_',
    ),
  },
  effect: 'read',
  async run(args, { callApi }) {
    return askFor(callApi, args)
  },
})

export const askForVariable = defineTool({
  name: ASK_FOR_VARIABLE,
  description:
    'Ask the person for one ordinary value (an address, a name, a setting; never a key, token or password: that is ask_for_secret) that a workflow’s code reads. The page opens that workflow’s variables with the name filled in. Save the graph that reads it first. Call it for each variable that list_workflow_variables does not list; then end your answer. Nothing is saved until the person saves it. Once all of them are saved you are told, and the workflow has them.',
  input: {
    workflowId: idInput('The workflow that needs it'),
    name: variableName
      .refine((name) => !namesASecret(name), 'Its name says it gives access: use ask_for_secret')
      .describe('Uppercase letters, digits and underscores, e.g. STORE_URL'),
    value: z
      .string()
      .max(1000)
      .refine(
        (value) => !value.includes('{{'),
        'A value, not a reference: for a shared variable, use use_shared_variables',
      )
      .optional()
      .describe('Only when the person gave it: it is filled in for them to check'),
  },
  effect: 'read',
  async run(args, { callApi }) {
    return askFor(callApi, args)
  },
})

async function askFor(
  callApi: ToolContext['callApi'],
  { workflowId, name }: { workflowId: string; name: string },
) {
  const res = await callApi(apiPath('/api/workflows/:id/graph', { id: workflowId }, {}))
  if (!res.ok) return refusedResult('No such workflow.')
  const { workflow, graphHash } = (await res.json()) as {
    workflow: { name: string }
    graphHash: string | null
  }
  // Asked first, the person would look at an empty canvas with values to fill in.
  if (graphHash === null) {
    return refusedResult(
      `${workflow.name} has no nodes yet. Save the whole graph first, reading ${name} by its name: the person sees what you built, and then what it needs.`,
    )
  }
  return jsonResult({
    asked: name,
    workflowName: workflow.name,
    note: 'The person sees that it is needed. End your answer.',
  })
}

/** Its instructions hold how to read a skill here already, and all it reads goes along with every later step. */
function withoutPreamble(tool: McpTool): McpTool {
  if (tool.name !== readSkill.name) return tool
  return { ...tool, run: (args) => Promise.resolve(textResult(skillPage(String(args['name'])))) }
}

/** Nobody checks the kind before it is made, and it can't change after: the model always names one. */
function withKindChosen(tool: McpTool): McpTool {
  if (tool.name !== createWorkflow.name || !tool.input['kind']) return tool
  const kind = z.enum(['script', 'workflow']).describe('"script" is a Function')
  return { ...tool, input: { ...tool.input, kind } }
}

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
  return [
    ...offered.map(withKindChosen).map(withoutPreamble),
    ...([askForSecret, askForVariable, installNodes] as unknown as McpTool[]),
  ]
}

/** A tool as a model is told of it. */
export function modelTool(tool: McpTool): ModelTool {
  const { $schema: _schema, ...input } = z.toJSONSchema(z.object(tool.input), { io: 'input' })
  return { name: tool.name, description: tool.description, input }
}
