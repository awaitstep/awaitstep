import { nanoid } from 'nanoid'
import { z } from 'zod'
import type { DatabaseAdapter } from '@awaitstep/db'
import type { AssistantCaller } from '../lib/assistant-call.js'
import { apiPath, type McpTool, type ToolContext } from '../mcp/tools/tool.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import { actionFacts, type ActionInput } from './facts.js'
import type { AnswerPart, ToolAnswer } from './model/types.js'
import type { AssistantRuntime } from './runtime.js'
import { WAITING_TOOLS } from './tools.js'

const log = createLogger('assistant')

export type ToolCall = Extract<AnswerPart, { type: 'call' }>

/** Which workflows a call's answer says it made or changed. */
const CHANGES_WORKFLOW = new Set([
  'save_workflow',
  'write_project_file',
  'delete_project_file',
  'commit_project_files',
  'use_shared_variables',
])

export interface ToolRun {
  answer: ToolAnswer
  /** The workflow it made or changed. */
  workflowId?: string
}

export interface ToolRunner {
  db: DatabaseAdapter
  runtime: AssistantRuntime
  caller: AssistantCaller & { turnId: string }
  context: ToolContext
}

const WAITS =
  'The person now sees a button for this. Nothing happened yet, and nothing will until they press it. End your answer; don’t call this again.'

const UNREAD_SAVE =
  'This workflow already has a version. Read it with get_workflow_graph and save with its graphHash.'

/** Runs one tool call the model made. What it wrote is checked first; whatever goes wrong is an answer, never a throw. */
export async function runToolCall(runner: ToolRunner, call: ToolCall): Promise<ToolRun> {
  const said = (text: string, isError = false): ToolAnswer => ({
    id: call.id,
    name: call.name,
    text: cut(text, runner.runtime.limits.toolAnswer),
    isError,
  })
  const tool = runner.runtime.tools.find((t) => t.name === call.name)
  if (!tool) return { answer: said(`There is no tool ${call.name}.`, true) }
  const input = z.object(tool.input).safeParse(call.input)
  if (!input.success) return { answer: said(z.prettifyError(input.error), true) }
  const args = input.data as Record<string, unknown>
  try {
    if (Object.hasOwn(WAITING_TOOLS, tool.name)) {
      const refused = await propose(runner, tool, args as unknown as ActionInput)
      return { answer: said(refused ?? WAITS, refused !== null) }
    }
    if (tool.name === 'save_workflow' && !args['baseGraphHash'] && (await hasVersion(runner, args)))
      return { answer: said(UNREAD_SAVE, true) }
    const result = await tool.run(args as never, runner.context)
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
    const workflowId = result.isError ? undefined : changedWorkflow(tool.name, args, text)
    return { answer: said(text, result.isError ?? false), ...(workflowId && { workflowId }) }
  } catch (error) {
    log.error('A tool of the Assistant failed', { tool: tool.name, ...errorForLog(error) })
    return { answer: said('It failed on the server.', true) }
  }
}

/** Puts what the model asked for in front of the person; answers why it can't be asked. */
async function propose(
  { db, runtime, caller }: ToolRunner,
  tool: McpTool,
  input: ActionInput,
): Promise<string | null> {
  const kind = WAITING_TOOLS[tool.name]!
  const read = await actionFacts(db, caller, kind, input)
  if ('refused' in read) return read.refused
  const now = Date.now()
  const asked = await runtime.store.assistantActions.propose({
    id: nanoid(),
    turnId: caller.turnId,
    kind,
    workflowId: input.id,
    input: JSON.stringify(input),
    facts: JSON.stringify(read.facts),
    now: new Date(now).toISOString(),
    expiresAt: new Date(now + runtime.limits.actionWaits).toISOString(),
  })
  return asked ? null : 'Not found'
}

async function hasVersion(runner: ToolRunner, args: Record<string, unknown>): Promise<boolean> {
  const res = await runner.context.callApi(
    apiPath('/api/workflows/:id/graph', { id: String(args['id']) }, args),
  )
  return res.ok && ((await res.json()) as { graphHash: string | null }).graphHash !== null
}

function changedWorkflow(
  tool: string,
  args: Record<string, unknown>,
  text: string,
): string | undefined {
  if (tool === 'create_workflow') return (JSON.parse(text) as { id?: string }).id
  return CHANGES_WORKFLOW.has(tool) ? String(args['id'] ?? args['workflowId']) : undefined
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n… (cut: ${text.length} characters)`
}
