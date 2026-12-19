import { whoami } from './account.js'
import { getWorkflow, listWorkflows } from './workflows.js'
import type { McpTool } from './tool.js'

/** Every tool the MCP endpoint offers, in the order clients list them. Add a group's tools here. */
export const MCP_TOOLS: readonly McpTool[] = [whoami, listWorkflows, getWorkflow] as McpTool[]
