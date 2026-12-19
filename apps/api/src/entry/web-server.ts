import { Hono, type Context } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { getConnInfo } from '@hono/node-server/conninfo'
import {
  hasMismatchedProof,
  IGNORED_FORWARDING_WARNING,
  ignoresForwarding,
  MISMATCHED_PROOF_WARNING,
  PROXY_CLIENT_HEADER,
  PROXY_SECRET_HEADER,
  resolveClientIp,
  type CompiledClientIpPolicy,
} from '../lib/client-ip.js'
import type { Logger } from '../lib/logger.js'

/** How the web server vouches for the client on the requests it passes on. */
export interface WebHop {
  /** The per-process secret the API trusts for this hop only. */
  secret: string
  /** The rules for a proxy in front (TRUSTED_PROXY_SECRET, TRUSTED_PROXIES). */
  policy: CompiledClientIpPolicy
}

/**
 * The request as the web server hands it on: the client resolved under the
 * same rules as the API, then stated with the per-process secret. Whatever
 * proof and forwarding headers the request arrived with are dropped — only
 * this process may vouch for itself, and under its proof the API would read
 * a client's own `X-Real-IP` / `X-Forwarded-For` as the address.
 *
 * The CDN header `TRUSTED_CLIENT_IP_HEADER` names is dropped for the same
 * reason: a client reaching this port can write it, and the API trusting
 * this hop's proof would then read the client's copy instead of the address
 * this hop resolved.
 */
export function withWebHop(
  request: Request,
  header: (name: string) => string | undefined,
  peer: string | undefined,
  hop: WebHop,
): Request {
  const client = resolveClientIp({ header }, peer, hop.policy)
  const headers = new Headers(request.headers)
  const claims =
    hop.policy.mode === 'proxied' && hop.policy.trustedClientHeader
      ? [...FORWARDED_CLIENT_HEADERS, hop.policy.trustedClientHeader]
      : FORWARDED_CLIENT_HEADERS
  for (const name of claims) headers.delete(name)
  headers.set(PROXY_SECRET_HEADER, hop.secret)
  if (client) headers.set(PROXY_CLIENT_HEADER, client)
  return new Request(request, { headers })
}

const FORWARDED_CLIENT_HEADERS = [PROXY_CLIENT_HEADER, 'x-real-ip', 'x-forwarded-for']

type Bindings = Record<string, unknown>

export interface WebServerOptions {
  /** The API app's fetch. Gets the same Node bindings, so it sees the real socket. */
  apiFetch: (request: Request, env: Bindings) => Response | Promise<Response>
  /** Server rendering for every page route. */
  ssrFetch: (request: Request) => Response | Promise<Response>
  /** The built client assets (`apps/web/dist/client`). */
  staticRoot: string
  /** How the connection's remote address is read; the socket in production. */
  peerAddress?: (c: Parameters<typeof getConnInfo>[0]) => string | undefined
  hop: WebHop
  logger: Pick<Logger, 'warn' | 'error'>
}

/**
 * The web server: `/api/*` goes to the API app in this process, then static
 * assets, then server rendering. So one port serves the whole dashboard.
 */
export function createWebServer(options: WebServerOptions): Hono {
  const peerAddress = options.peerAddress ?? ((c) => getConnInfo(c).remote.address)
  const app = new Hono()
  let warnedIgnoredForwarding = false
  let warnedMismatchedProof = false

  // Every request the API sees from here carries this hop's proof, so the
  // API's own checks for a proxy in front can't fire: they run here, against
  // the request as it arrived.
  const handOn = (c: Context): Request => {
    const header = (name: string) => c.req.header(name)
    const peer = peerAddress(c)
    if (hasMismatchedProof({ header }, options.hop.policy)) {
      if (!warnedMismatchedProof) {
        warnedMismatchedProof = true
        options.logger.warn(MISMATCHED_PROOF_WARNING)
      }
    } else if (
      !warnedIgnoredForwarding &&
      ignoresForwarding({ header }, peer, options.hop.policy)
    ) {
      warnedIgnoredForwarding = true
      options.logger.warn(IGNORED_FORWARDING_WARNING)
    }
    return withWebHop(c.req.raw, header, peer, options.hop)
  }

  // Through the redacting logger, not Hono's console default. The API
  // answers its own errors; this catches the hop itself or a page render.
  app.onError((err, c) => {
    options.logger.error('Web server request failed', err)
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) {
      return c.json({ error: 'Internal server error' }, 500)
    }
    return c.text('Internal Server Error', 500)
  })

  // First, so no file under the client build can shadow an API route. The
  // response goes back as is: run and deploy streams must not be buffered.
  app.all('/api/*', (c) => options.apiFetch(handOn(c), c.env as Bindings))
  // OAuth discovery for agent apps (MCP) lives at the origin's root.
  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/*',
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/*',
  ]) {
    app.on(['GET', 'HEAD'], path, (c) => options.apiFetch(handOn(c), c.env as Bindings))
  }

  app.use('/*', serveStatic({ root: options.staticRoot }))

  app.all('/*', (c) => options.ssrFetch(handOn(c)))

  return app
}
