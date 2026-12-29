import { assistantCalls, type AssistantCaller } from '../lib/assistant-call.js'
import { inProcessCallAddress } from '../lib/client-ip.js'
import type { CallApi } from '../mcp/tools/tool.js'

/** Answers a request to this API in-process. */
export type FetchApp = (request: Request) => Promise<Response>

/**
 * This API as the person the Assistant answers: every route checks them as it
 * checks an access key they made, with the roles they hold at that moment.
 */
export function assistantCallApi(
  caller: AssistantCaller,
  request: { url: string; clientIp: string | undefined },
  fetchApp: FetchApp,
): CallApi {
  return (path, init) => {
    const headers = new Headers(init?.headers)
    if (init?.body !== undefined) headers.set('content-type', 'application/json')
    const call = new Request(new URL(path, request.url), {
      method: init?.method ?? 'GET',
      headers,
      ...(init?.body !== undefined && { body: JSON.stringify(init.body) }),
    })
    assistantCalls.set(call, caller)
    inProcessCallAddress.set(call, request.clientIp)
    return fetchApp(call)
  }
}
