import { z } from 'zod'
import { apiPath, apiResult, defineTool, idInput, jsonResult, placeInput } from './tool.js'
import { ownVariableNames } from './variables.js'

const workflowId = idInput('Workflow id, as list_workflows or create_workflow gives it')

export const listWorkflows = defineTool({
  name: 'list_workflows',
  description: 'List the workflows (or functions) this connection can read.',
  input: {
    ...placeInput,
    kind: z.enum(['workflow', 'script']).optional().describe('Only workflows, or only functions'),
    cursor: z.string().max(512).optional().describe('nextCursor from the previous page'),
  },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/workflows', {}, args, { kind: args.kind, cursor: args.cursor })),
    )
  },
})

export const getWorkflow = defineTool({
  name: 'get_workflow',
  description:
    'Read one workflow’s record (name, kind, workspace, dates) by its id, with its own variables by name.',
  input: { id: workflowId, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    const res = await callApi(apiPath('/api/workflows/:id', { id: args.id }, args))
    if (!res.ok) return apiResult(res)
    // Its own variables by name only: a plain value can still be a credential.
    const { envVars, ...record } = (await res.json()) as { envVars: string | null }
    return jsonResult({ ...record, variables: ownVariableNames({ envVars }) })
  },
})

export const getWorkflowGraph = defineTool({
  name: 'get_workflow_graph',
  description:
    'Read the graph of a workflow’s newest version (the IR), and the graphHash save_workflow needs. Read it before every change: a save on an older hash is refused.',
  input: { id: workflowId, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(await callApi(apiPath('/api/workflows/:id/graph', { id: args.id }, args)))
  },
})

/** How to choose a kind, in short; the `awaitstep` skill's references/function-or-workflow.md is the long form. */
export const KIND_RULE =
  'Make a Function (kind "script"), also when the person says “workflow”: people use that word for both. Make a workflow (kind "workflow") only when something sleeps or waits, the work may outlast one invocation or goes through a list without a fixed end, a step has to be retried without repeating the steps before it (a charge, then a receipt), or the person asks to pause runs or see each step.'

export const createWorkflow = defineTool({
  name: 'create_workflow',
  description:
    'Create an empty workflow (or a function, kind "script"; the kind cannot change later). It has no version until save_workflow. Without a workspaceId it goes in the project’s oldest workspace. ' +
    KIND_RULE,
  input: {
    ...placeInput,
    name: z.string().min(1).max(255),
    description: z.string().max(1000).optional().describe('One short line: what it does'),
    kind: z.enum(['workflow', 'script']).optional().describe('Defaults to "workflow"'),
  },
  effect: 'write',
  async run(args, { callApi }) {
    const body = {
      name: args.name,
      ...(args.description !== undefined && { description: args.description }),
      ...(args.kind && { kind: args.kind }),
    }
    return apiResult(await callApi(apiPath('/api/workflows', {}, args), { method: 'POST', body }))
  },
})

export const saveWorkflow = defineTool({
  name: 'save_workflow',
  description:
    'Save a graph (IR) as the workflow’s next version, with the same checks as the canvas. Send baseGraphHash from get_workflow_graph or the last save; leave it out only for a workflow with no version yet. A 409 means someone saved first: read the graph again. A 400 lists what to fix. The newest version that was never deployed is saved over in place.',
  input: {
    id: workflowId,
    ...placeInput,
    ir: z
      .record(z.string(), z.unknown())
      .describe('The whole IR document; read_skill_file awaitstep-workflows references/ir.md'),
    baseGraphHash: z.string().min(1).max(64).optional(),
  },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    const body = {
      ir: args.ir,
      ...(args.baseGraphHash && { baseGraphHash: args.baseGraphHash }),
    }
    return apiResult(
      await callApi(apiPath('/api/workflows/:id/versions', { id: args.id }, args), {
        method: 'POST',
        body,
      }),
    )
  },
})

export const checkWorkflow = defineTool({
  name: 'check_workflow',
  description:
    'Check the saved workflow’s project the way a deploy would build it, without changing anything. ok: false still answers normally: read the diagnostics. Run it after every save.',
  input: { id: workflowId, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/workflows/:id/source/check', { id: args.id }, args), {
        method: 'POST',
        body: {},
      }),
    )
  },
})

export const deleteWorkflow = defineTool({
  name: 'delete_workflow',
  description:
    'Delete a workflow or function for good, with its versions and runs. Only once it is deployed nowhere: take it down from every account first (take_down_workflow). Refused while a live version is locked. brokenCallers in the answer counts the workflows whose calls to it now break, and names those this connection can see. Ask the person first.',
  input: { id: workflowId, ...placeInput },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/workflows/:id', { id: args.id }, args), { method: 'DELETE' }),
    )
  },
})
