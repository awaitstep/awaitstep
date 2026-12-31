import { McpServer, createMcpHandler } from '@modelcontextprotocol/server'
import type { Context, MiddlewareHandler } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../types.js'
import { agentToolCalls } from '../lib/agent-tool-call.js'
import { inProcessCallAddress } from '../lib/client-ip.js'
import { serverInstructions } from './skills/instructions.js'
import { MCP_TOOLS } from './tools/index.js'
import { toolAnnotations, type CallApi, type McpTool, type ToolContext } from './tools/tool.js'

/** The server's name and version, as clients show them. */
const SERVER_INFO = { name: 'awaitstep', version: '1.0.0' }

/** What an agent is told on connecting: the rules, and the skills to read. */
export const SERVER_INSTRUCTIONS = serverInstructions()

/** What the endpoint offers: the default tools and words, or the ones a deployment gives. */
export interface McpOffer {
  tools?: readonly McpTool[]
  /** Replaces all an agent is told on connecting. */
  instructions?: string
  /**
   * Lines on where this edition differs from what the skills say, told on
   * connecting and at the top of every skill: an app may not pass the first on.
   */
  edition?: readonly string[]
}

function buildServer(context: ToolContext, offer: McpOffer): McpServer {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      offer.instructions ??
      (offer.edition ? serverInstructions(offer.edition) : SERVER_INSTRUCTIONS),
  })
  for (const tool of offer.tools ?? MCP_TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: z.object(tool.input),
        annotations: toolAnnotations(tool),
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
    // The key middleware's "use an access key" would send an agent app the wrong way.
    if (!c.req.header('authorization')) c.res = c.json({ error: MCP_SIGN_IN }, 401)
    c.res.headers.set('WWW-Authenticate', await challenge(c.req.url))
  }
}

/** What a request with no token is told: the challenge header says where to sign in. */
export const MCP_SIGN_IN = 'Sign in through the agent app to use this endpoint'

/** A JSON-RPC batch: one message per request. */
export const BATCH_REFUSED = 'Send one message per request; batches aren’t supported'

/** Tool calls one agent app may make a minute: each is one or a few API calls. */
export const MCP_CALLS_PER_MINUTE = 120

/** Agent apps sign in; an access key is not an agent app's token. */
export const NOT_AN_AGENT_TOKEN = 'Connect through the agent app’s sign-in, not an access key'

/**
 * `POST /api/mcp`, once the request's token was judged like any key's (see
 * the auth middleware): each tool calls this API in-process with that same
 * token, so the grant's checks apply as they do to any key.
 */
export function mcpRoute(
  fetchApp: (c: Context<AppEnv>, request: Request) => Promise<Response>,
  offer: McpOffer = {},
): (c: Context<AppEnv>) => Promise<Response> {
  return async (c) => {
    const grant = c.get('apiKey')
    if (grant?.source !== 'oauth') return c.json({ error: NOT_AN_AGENT_TOKEN }, 401)
    // One message per request (batches left MCP in 2025-06-18): a batch would
    // run many tools for one count of the endpoint's limit.
    if ((await c.req.raw.clone().text()).trimStart().startsWith('[')) {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32600, message: BATCH_REFUSED } },
        400,
      )
    }
    const authorization = c.req.header('authorization') ?? ''
    const clientIp = c.get('clientIp')
    const callApi: CallApi = (path, init) => {
      const headers = new Headers(init?.headers)
      // Set after a tool's own headers (a file's If-Match), whatever their case:
      // nothing a tool sends replaces the grant's token.
      headers.set('authorization', authorization)
      if (init?.body !== undefined) headers.set('content-type', 'application/json')
      const request = new Request(new URL(path, c.req.url), {
        method: init?.method ?? 'GET',
        headers,
        ...(init?.body !== undefined && { body: JSON.stringify(init.body) }),
      })
      // Limited by the agent app's own address, not one bucket for every app.
      inProcessCallAddress.set(request, clientIp)
      agentToolCalls.add(request)
      return fetchApp(c, request)
    }
    // The grant's own scope, held to its organization: the names list_places shows.
    const places = () =>
      c.get('db').keyPlaces(c.get('organizationId'), grant.projectScopes, grant.workspaceScopes)
    const handler = createMcpHandler(() =>
      buildServer({ grant, callApi, places, edition: offer.edition }, offer),
    )
    return handler.fetch(c.req.raw)
  }
}
