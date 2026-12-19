import { McpServer, createMcpHandler } from '@modelcontextprotocol/server'
import type { Context, MiddlewareHandler } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../types.js'
import { MCP_TOOLS } from './tools/index.js'
import type { CallApi, ToolContext } from './tools/tool.js'

/** The server's name and version, as clients show them. */
const SERVER_INFO = { name: 'awaitstep', version: '1.0.0' }

function buildServer(context: ToolContext): McpServer {
  const server = new McpServer(SERVER_INFO)
  for (const tool of MCP_TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: z.object(tool.input),
        ...(tool.readOnly && { annotations: { readOnlyHint: true } }),
      },
      (args: Record<string, unknown>) => tool.run(args as never, context),
    )
  }
  return server
}

/**
 * Adds the sign-in challenge to every refusal of an MCP request, after the
 * request was judged: a missing, expired or revoked grant tells the agent app
 * where to sign the person in again (RFC 9728).
 */
export function mcpChallenge(
  challenge: (url: string) => Promise<string>,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next()
    if (c.res.status !== 401) return
    // The key middleware's "use an API key" would send an agent app the wrong way.
    if (!c.req.header('authorization')) c.res = c.json({ error: MCP_SIGN_IN }, 401)
    c.res.headers.set('WWW-Authenticate', await challenge(c.req.url))
  }
}

/** What a request with no token is told: the challenge header says where to sign in. */
export const MCP_SIGN_IN = 'Sign in through the agent app to use this endpoint'

/** Agent apps sign in; an API key is not an agent app's token. */
export const NOT_AN_AGENT_TOKEN = 'Connect through the agent app’s sign-in, not an API key'

/**
 * `POST /api/mcp`, once the request's token was judged like any key's (see
 * the auth middleware): each tool calls this API in-process with that same
 * token, so the grant's checks apply as they do to any key.
 */
export function mcpRoute(
  fetchApp: (c: Context<AppEnv>, request: Request) => Promise<Response>,
): (c: Context<AppEnv>) => Promise<Response> {
  return async (c) => {
    const grant = c.get('apiKey')
    if (grant?.source !== 'oauth') return c.json({ error: NOT_AN_AGENT_TOKEN }, 401)
    const authorization = c.req.header('authorization') ?? ''
    const callApi: CallApi = (path, init) =>
      fetchApp(
        c,
        new Request(new URL(path, c.req.url), {
          method: init?.method ?? 'GET',
          headers: {
            authorization,
            ...(init?.body !== undefined && { 'content-type': 'application/json' }),
          },
          ...(init?.body !== undefined && { body: JSON.stringify(init.body) }),
        }),
      )
    const handler = createMcpHandler(() => buildServer({ grant, callApi }))
    return handler.fetch(c.req.raw)
  }
}
