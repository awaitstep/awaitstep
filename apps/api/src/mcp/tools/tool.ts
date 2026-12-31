import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/server'
import type { KeyPlace } from '@awaitstep/db'
import { z } from 'zod'
import type { ApiKeyContext } from '../../types.js'

/** Calls this API in-process with the agent app's own token, so every key check applies. */
export type CallApi = (
  path: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> },
) => Promise<Response>

/** What a tool runs with: the grant it acts as, and the API as that grant. */
export interface ToolContext {
  grant: ApiKeyContext
  callApi: CallApi
  /** The projects and workspaces the grant reaches, by name: one read of its own scope. */
  places(): Promise<KeyPlace[]>
  /** Where this edition differs from what the skills say. */
  edition?: readonly string[]
}

/**
 * What a tool does, so agent apps know when to ask first:
 * - `read` changes nothing;
 * - `write` changes AwaitStep's own records;
 * - `external` reaches outside AwaitStep (a deploy to an account, a run that
 *   may send or charge): apps should ask the person every time.
 */
export type ToolEffect = 'read' | 'write' | 'external'

/** One MCP tool: its name and words for the agent, its input, and what it does. */
export interface McpTool<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string
  description: string
  input: Shape
  effect: ToolEffect
  /** A `write` that may replace or remove what was there (a save over the newest draft, a delete). */
  replaces?: boolean
  run(args: z.infer<z.ZodObject<Shape>>, context: ToolContext): Promise<CallToolResult>
}

/** Keeps a tool's input type through the registry's list. */
export function defineTool<Shape extends z.ZodRawShape>(tool: McpTool<Shape>): McpTool<Shape> {
  return tool
}

/** The hints MCP clients read to decide whether to ask before a call. */
export function toolAnnotations(tool: Pick<McpTool, 'effect' | 'replaces'>): ToolAnnotations {
  switch (tool.effect) {
    case 'read':
      return { readOnlyHint: true, openWorldHint: false }
    case 'write':
      return { readOnlyHint: false, destructiveHint: tool.replaces ?? false, openWorldHint: false }
    case 'external':
      return { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  }
}

/** Where a call goes when the grant reaches several places: ids from `list_places`. */
export const placeInput = {
  projectId: z
    .string()
    .max(256)
    .optional()
    .describe('Project id from list_places; needed only when the grant reaches several projects'),
  workspaceId: z
    .string()
    .max(256)
    .optional()
    .describe(
      'Workspace id from list_places or list_workspaces; needed only when the grant reaches several workspaces',
    ),
}

/**
 * An id as a tool takes it, from another tool's answer. `.` and `..` are
 * refused: a URL resolves them as path steps, so the call would reach another
 * route than the tool's (every other character is encoded by `apiPath`).
 */
export const idInput = (what: string) =>
  z
    .string()
    .min(1)
    .max(256)
    .refine((id) => id !== '.' && id !== '..', 'Not an id')
    .describe(what)

/** The query naming the place a tool was given, if any. */
export function placeQuery(args: { projectId?: string; workspaceId?: string }): URLSearchParams {
  const params = new URLSearchParams()
  if (args.projectId) params.set('projectId', args.projectId)
  if (args.workspaceId) params.set('workspaceId', args.workspaceId)
  return params
}

/**
 * An API path with the place a tool was given and any other query values.
 * Each `:name` in `template` is filled from `ids`, encoded so an id stays one
 * path segment: an id with a slash or `..` cannot reach another route.
 */
export function apiPath(
  template: string,
  ids: Record<string, string>,
  args: { projectId?: string; workspaceId?: string },
  extra: Record<string, string | number | undefined> = {},
): string {
  const path = template.replace(/:(\w+)/g, (_, name: string) => {
    const id = ids[name]
    if (id === undefined) throw new Error(`apiPath: no value for :${name}`)
    return encodeURIComponent(id)
  })
  const query = placeQuery(args)
  for (const [name, value] of Object.entries(extra)) {
    if (value !== undefined && value !== '') query.set(name, String(value))
  }
  return query.size > 0 ? `${path}?${query}` : path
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

/** A refusal the tool made itself, before any call. */
export function refusedResult(reason: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: reason }] }
}

/** Plain text, such as a guide page. */
export function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}
