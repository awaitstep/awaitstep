import type { CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { ApiKeyContext } from '../../types.js'

/** Calls this API in-process with the agent app's own token, so every key check applies. */
export type CallApi = (
  path: string,
  init?: { method?: string; body?: unknown },
) => Promise<Response>

/** What a tool runs with: the grant it acts as, and the API as that grant. */
export interface ToolContext {
  grant: ApiKeyContext
  callApi: CallApi
}

/** One MCP tool: its name and words for the agent, its input, and what it does. */
export interface McpTool<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string
  description: string
  input: Shape
  /** Changes nothing: clients may call it without asking. */
  readOnly: boolean
  run(args: z.infer<z.ZodObject<Shape>>, context: ToolContext): Promise<CallToolResult>
}

/** Keeps a tool's input type through the registry's list. */
export function defineTool<Shape extends z.ZodRawShape>(tool: McpTool<Shape>): McpTool<Shape> {
  return tool
}

/** Where a call goes when the grant reaches several places: ids from `whoami`. */
export const placeInput = {
  projectId: z
    .string()
    .optional()
    .describe('Project id from whoami; needed only when the grant reaches several projects'),
  workspaceId: z
    .string()
    .optional()
    .describe('Workspace id from whoami; needed only when the grant reaches several workspaces'),
}

/** The query naming the place a tool was given, if any. */
export function placeQuery(args: { projectId?: string; workspaceId?: string }): URLSearchParams {
  const params = new URLSearchParams()
  if (args.projectId) params.set('projectId', args.projectId)
  if (args.workspaceId) params.set('workspaceId', args.workspaceId)
  return params
}

/** The API's answer as a tool result: its body, and an error when it refused. */
export async function apiResult(res: Response): Promise<CallToolResult> {
  const text = await res.text()
  if (res.ok) return { content: [{ type: 'text', text }] }
  return { isError: true, content: [{ type: 'text', text: `HTTP ${res.status}: ${text}` }] }
}

/** A plain JSON answer the tool built itself. */
export function jsonResult(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}
