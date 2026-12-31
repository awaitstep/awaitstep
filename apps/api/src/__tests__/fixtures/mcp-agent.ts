import { expect } from 'vitest'
import { eq } from 'drizzle-orm'
import { bundledNodeDefinitions, presetPermissions, type KeyPreset } from '@awaitstep/ir'
import { buildNodeRegistry } from '../../lib/node-registry.js'
import type { AcceptedAuth } from '../../middleware/auth.js'
import { createSqliteApp, type SqliteApp } from '../sqlite-app.js'
import type { FakeTestSessionRunner } from '../helpers.js'

// An agent app calling the MCP endpoint of a SQLite test app: grants stored
// as OAuth keys, opened by `agent-<grantId>` tokens as the real verifier would.

export const AGENT_CLIENT_ID = 'https://agent.example/client.json'

export function createAgentApp(
  testSessionRunner?: FakeTestSessionRunner,
  acceptedAuth?: AcceptedAuth,
): SqliteApp {
  return createSqliteApp({
    ...(testSessionRunner && { testSessionRunner }),
    ...(acceptedAuth && { acceptedAuth }),
    // The client's address comes from one header, as behind Cloudflare.
    clientIpPolicy: { mode: 'edge', header: 'cf-connecting-ip' },
    nodeRegistry: buildNodeRegistry({ definitions: [...bundledNodeDefinitions], templates: {} }),
    mcp: {
      resource: 'https://app.example/api/mcp',
      tokens: async (request) => {
        const token = request.headers.get('authorization')?.match(/^Bearer agent-(.+)$/)?.[1]
        return token ? { grantId: token, clientId: AGENT_CLIENT_ID } : null
      },
      challenge: async () => 'Bearer resource_metadata="https://app.example/.well-known/x"',
    },
  })
}

export type GrantPlace =
  | { level: 'organization' }
  | { level: 'project'; projectId: string }
  | { level: 'workspace'; workspaceId: string }

/** A grant `userId` gave an agent app at a place (workspaces of `p-101`), with a preset grid. */
export async function agentGrant(
  h: SqliteApp,
  id: string,
  at: GrantPlace,
  preset: KeyPreset,
  userId = 'u-ama',
) {
  const place =
    at.level === 'workspace'
      ? { level: 'workspace' as const, projectId: 'p-101', workspaceId: at.workspaceId }
      : at
  await h.seed.key(id, userId, place, presetPermissions(at.level, preset))
  await h.db
    .update(h.schema.apiKeys)
    .set({ source: 'oauth', oauthClientId: AGENT_CLIENT_ID })
    .where(eq(h.schema.apiKeys.id, id))
}

export interface ToolAnswer {
  isError?: boolean
  text: string
}

export function postMcp(h: SqliteApp, grantId: string, body: unknown, address = '198.51.100.1') {
  return h.app.request('/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer agent-${grantId}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'cf-connecting-ip': address,
    },
    body: JSON.stringify(body),
  })
}

/** One JSON-RPC call; the answer is one server-sent event whose data line is the reply. */
export async function rpc(
  h: SqliteApp,
  grantId: string,
  method: string,
  params: Record<string, unknown>,
  address?: string,
) {
  const res = await postMcp(h, grantId, { jsonrpc: '2.0', id: 1, method, params }, address)
  expect(res.status).toBe(200)
  const data = (await res.text()).split('\n').find((line) => line.startsWith('data: '))
  return JSON.parse(data!.slice('data: '.length)) as {
    result?: Record<string, unknown>
    error?: { message: string }
  }
}

/** One tool call as the agent app makes it; the answer's text, raw. */
export async function callTool(
  h: SqliteApp,
  grantId: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolAnswer> {
  const { result, error } = await rpc(h, grantId, 'tools/call', { name, arguments: args })
  if (error) return { isError: true, text: error.message }
  const content = result!.content as { text: string }[]
  return { isError: result!.isError as boolean | undefined, text: content[0]!.text }
}

/** A successful answer's JSON. */
export function answerJson(answer: ToolAnswer) {
  expect(answer.isError, answer.text).toBeFalsy()
  return JSON.parse(answer.text)
}
