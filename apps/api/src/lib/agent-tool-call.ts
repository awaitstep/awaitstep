/**
 * The requests an agent app's tools make to this API in-process, after the
 * MCP endpoint judged the app's token. Keyed by the `Request` object itself,
 * so nothing a client sends can claim an entry; the app reads it before
 * anything else and keeps it on the context. It only says where the request
 * came from: the token it carries is judged again, like any key's.
 */
export const agentToolCalls = new WeakSet<Request>()
