import { describe, it, expect, vi } from 'vitest'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { createWebServer, withWebHop, type WebHop } from '../entry/web-server.js'
import {
  compileClientIpPolicy,
  PROXY_CLIENT_HEADER,
  PROXY_SECRET_HEADER,
  resolveClientIp,
} from '../lib/client-ip.js'
import { serveAddressesFromEnv } from '../entry/serve-config.js'

const HOP_SECRET = 'h'.repeat(64)
const FRONT_SECRET = 'f'.repeat(64)
const staticRoot = fileURLToPath(new URL('./fixtures/web-client', import.meta.url))
const peerHeader = 'x-test-peer'

function hop(withFrontProxy = false): WebHop {
  return {
    secret: HOP_SECRET,
    policy: compileClientIpPolicy({
      mode: 'proxied',
      proxySecrets: withFrontProxy ? [FRONT_SECRET] : [],
      trustedProxies: [],
    }),
  }
}

/** The API's own rule: it trusts exactly the hop's secret. */
const apiPolicy = compileClientIpPolicy({
  mode: 'proxied',
  proxySecrets: [HOP_SECRET],
  trustedProxies: [],
})

describe('withWebHop', () => {
  it.each([
    {
      name: 'no proxy in front: the client is the socket address',
      front: false,
      headers: {},
      client: '203.0.113.7',
    },
    {
      name: 'a proxy with the right secret names the client',
      front: true,
      headers: { [PROXY_SECRET_HEADER]: FRONT_SECRET, [PROXY_CLIENT_HEADER]: '198.51.100.4' },
      client: '198.51.100.4',
    },
    {
      name: 'a forged client without the secret is dropped',
      front: false,
      headers: { [PROXY_CLIENT_HEADER]: '198.51.100.99', 'x-forwarded-for': '198.51.100.98' },
      client: '203.0.113.7',
    },
    {
      name: 'a forged proof is replaced by the hop secret',
      front: false,
      headers: { [PROXY_SECRET_HEADER]: HOP_SECRET, [PROXY_CLIENT_HEADER]: '198.51.100.99' },
      client: '203.0.113.7',
    },
    {
      name: 'no address known: a forged client is removed, not passed on',
      front: false,
      peer: undefined,
      headers: { [PROXY_CLIENT_HEADER]: '198.51.100.99' },
      client: undefined,
    },
    {
      name: 'no address known: a forged X-Real-IP is not believed under the hop proof',
      front: false,
      peer: undefined,
      headers: { 'x-real-ip': '198.51.100.97' },
      client: undefined,
    },
    {
      name: 'no address known: a forged X-Forwarded-For is not believed under the hop proof',
      front: false,
      peer: undefined,
      headers: { 'x-forwarded-for': '198.51.100.96' },
      client: undefined,
    },
  ])('$name', ({ front, headers, client, ...rest }) => {
    const peer = 'peer' in rest ? rest.peer : '203.0.113.7'
    const incoming = new Request('http://localhost:3000/api/health', {
      headers: headers as Record<string, string>,
    })
    const out = withWebHop(
      incoming,
      (name) => incoming.headers.get(name) ?? undefined,
      peer,
      hop(front),
    )
    expect(out.headers.get(PROXY_SECRET_HEADER)).toBe(HOP_SECRET)
    // What the API makes of it is what counts: its rate limits key on this.
    const resolved = resolveClientIp(
      { header: (name) => out.headers.get(name) ?? undefined },
      peer,
      apiPolicy,
    )
    expect(resolved).toBe(client)
  })
})

describe('withWebHop behind a platform proxy (TRUSTED_PROXY_HOPS=1)', () => {
  const platformHop: WebHop = {
    secret: HOP_SECRET,
    policy: compileClientIpPolicy({
      mode: 'proxied',
      proxySecrets: [],
      trustedProxies: [],
      trustedHops: 1,
    }),
  }

  it.each([
    ['the entry the platform appended', '6.6.6.6, 203.0.113.9', '203.0.113.9'],
    ['the same client, whatever it forged on the left', '7.7.7.7, 203.0.113.9', '203.0.113.9'],
    ['no one when nothing was appended', undefined, undefined],
  ])('hands the API %s', (_, forwarded, client) => {
    const incoming = new Request('http://localhost:3000/api/health', {
      headers: forwarded ? { 'x-forwarded-for': forwarded } : {},
    })
    const out = withWebHop(
      incoming,
      (name) => incoming.headers.get(name) ?? undefined,
      '10.0.0.1',
      platformHop,
    )
    const resolved = resolveClientIp(
      { header: (name) => out.headers.get(name) ?? undefined },
      '127.0.0.1',
      apiPolicy,
    )
    expect(resolved).toBe(client)
  })
})

describe('withWebHop with TRUSTED_CLIENT_IP_HEADER set', () => {
  const cdnHop: WebHop = {
    secret: HOP_SECRET,
    policy: compileClientIpPolicy({
      mode: 'proxied',
      proxySecrets: [FRONT_SECRET],
      trustedProxies: [],
      trustedClientHeader: 'CF-Connecting-IP',
    }),
  }
  const apiWithCdn = compileClientIpPolicy({
    mode: 'proxied',
    proxySecrets: [HOP_SECRET],
    trustedProxies: [],
    trustedClientHeader: 'CF-Connecting-IP',
  })
  const asApi = (out: Request) =>
    resolveClientIp(
      { header: (name) => out.headers.get(name) ?? undefined },
      '127.0.0.1',
      apiWithCdn,
    )

  it('hands on the client the CDN header names when the proxy proves itself', () => {
    const incoming = new Request('http://localhost:3000/api/health', {
      headers: {
        [PROXY_SECRET_HEADER]: FRONT_SECRET,
        'cf-connecting-ip': '198.51.100.7',
        'x-real-ip': '162.159.113.4',
      },
    })
    const out = withWebHop(
      incoming,
      (name) => incoming.headers.get(name) ?? undefined,
      '172.19.0.3',
      cdnHop,
    )
    expect(asApi(out)).toBe('198.51.100.7')
  })

  it('drops a CDN header the client wrote itself, so the API cannot read it', () => {
    // The regression: the hop's proof is valid, and the API would have taken
    // the client's own copy of the header before the address this hop stated.
    const incoming = new Request('http://localhost:3000/api/health', {
      headers: { 'cf-connecting-ip': '198.51.100.9' },
    })
    const out = withWebHop(
      incoming,
      (name) => incoming.headers.get(name) ?? undefined,
      '203.0.113.7',
      cdnHop,
    )
    expect(out.headers.get('cf-connecting-ip')).toBe(null)
    expect(asApi(out)).toBe('203.0.113.7')
  })

  it('falls back to the address the proxy saw on Cloudflare’s placeholder', () => {
    const incoming = new Request('http://localhost:3000/api/health', {
      headers: {
        [PROXY_SECRET_HEADER]: FRONT_SECRET,
        'cf-connecting-ip': '2a06:98c0:3600::103',
        'x-real-ip': '162.159.113.4',
      },
    })
    const out = withWebHop(
      incoming,
      (name) => incoming.headers.get(name) ?? undefined,
      '172.19.0.3',
      cdnHop,
    )
    expect(asApi(out)).toBe('162.159.113.4')
  })
})

/** A stand-in API: echoes what reached it, and streams on /api/stream. */
function fakeApi() {
  const api = new Hono()
  api.get('/api/health', (c) => c.json({ status: 'ok', runtime: 'node' }))
  api.post('/api/echo', async (c) =>
    c.json({
      body: await c.req.text(),
      client: c.req.header(PROXY_CLIENT_HEADER),
      proof: c.req.header(PROXY_SECRET_HEADER),
      env: Object.keys((c.env as Record<string, unknown>) ?? {}),
    }),
  )
  api.get('/api/stream', () => {
    // Never closes on its own: a buffered body would hang the test.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: started\ndata: {}\n\n'))
      },
    })
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  })
  return api
}

function testLogger() {
  return { warn: vi.fn(), error: vi.fn() }
}

/** Server rendering's stand-in: says which page it got and who it was told the client is. */
function echoSsr(request: Request) {
  return Response.json({
    page: new URL(request.url).pathname,
    proof: request.headers.get(PROXY_SECRET_HEADER),
    client: request.headers.get(PROXY_CLIENT_HEADER),
  })
}

function server(
  overrides: Partial<Parameters<typeof createWebServer>[0]> = {},
  logger = testLogger(),
) {
  const api = fakeApi()
  return createWebServer({
    apiFetch: (request, env) => api.fetch(request, env),
    ssrFetch: echoSsr,
    staticRoot,
    peerAddress: (c) => c.req.header(peerHeader),
    hop: hop(),
    logger,
    ...overrides,
  })
}

const peer = { [peerHeader]: '203.0.113.7' }

describe('createWebServer', () => {
  it('answers /api/health from the API, not server rendering or a file of that name', async () => {
    const res = await server().request('/api/health', { headers: peer })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok', runtime: 'node' })
  })

  it('passes a request body, the resolved client and the Node bindings to the API', async () => {
    const env = { incoming: {}, outgoing: {} }
    const res = await server().request(
      '/api/echo',
      { method: 'POST', body: '{"name":"flow"}', headers: peer },
      env,
    )
    expect(await res.json()).toEqual({
      body: '{"name":"flow"}',
      client: '203.0.113.7',
      proof: HOP_SECRET,
      env: ['incoming', 'outgoing'],
    })
  })

  it('streams an API event stream without waiting for it to end', async () => {
    const res = await server().request('/api/stream', { headers: peer })
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    const reader = res.body!.getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toContain('event: started')
    await reader.cancel()
  })

  it.each(['/sign-in', '/apix', '/api-docs'])('renders %s on the server', async (path) => {
    const res = await server().request(path, { headers: peer })
    expect((await res.json()).page).toBe(path)
  })

  it('tells server rendering the client under the hop proof, never a forged one', async () => {
    const res = await server().request('/sign-in', {
      headers: { ...peer, [PROXY_CLIENT_HEADER]: '198.51.100.99' },
    })
    expect(await res.json()).toEqual({
      page: '/sign-in',
      proof: HOP_SECRET,
      client: '203.0.113.7',
    })
  })

  it('serves a built asset from the client folder', async () => {
    const res = await server().request('/assets/app.css', { headers: peer })
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('color: #123456')
  })

  it.each([
    { path: '/api/health', type: 'application/json', body: { error: 'Internal server error' } },
    { path: '/sign-in', type: 'text/plain', body: 'Internal Server Error' },
  ])('answers a failure on $path with a 500 and logs it', async ({ path, type, body }) => {
    const logger = testLogger()
    const fail = () => {
      throw new Error('render failed')
    }
    const res = await server({ apiFetch: fail, ssrFetch: fail }, logger).request(path, {
      headers: peer,
    })
    expect(res.status).toBe(500)
    expect(res.headers.get('content-type')).toContain(type)
    expect(type === 'application/json' ? await res.json() : await res.text()).toEqual(body)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})

describe('createWebServer warnings', () => {
  function withFrontProxy(logger = testLogger()) {
    const api = fakeApi()
    return {
      logger,
      server: createWebServer({
        apiFetch: (request, env) => api.fetch(request, env),
        ssrFetch: echoSsr,
        staticRoot,
        peerAddress: (c) => c.req.header(peerHeader),
        hop: hop(true),
        logger,
      }),
    }
  }

  const wrongProof = {
    [peerHeader]: '172.18.0.2',
    [PROXY_SECRET_HEADER]: 'b'.repeat(64),
    'x-real-ip': '198.51.100.9',
  }

  it('says a wrong proxy secret once, and keys the request on its connection', async () => {
    const { logger, server: instance } = withFrontProxy()
    const first = await instance.request('/api/echo', { method: 'POST', headers: wrongProof })
    expect(await first.json()).toMatchObject({ client: '172.18.0.2' })
    await instance.request('/api/echo', { method: 'POST', headers: wrongProof })
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0]![0]).toContain('matches no TRUSTED_PROXY_SECRET')
  })

  it('names a missing proof separately from a wrong one', async () => {
    const { logger, server: instance } = withFrontProxy()
    await instance.request('/api/echo', { method: 'POST', headers: wrongProof })
    await instance.request('/api/echo', {
      method: 'POST',
      headers: { [peerHeader]: '172.18.0.2', 'x-real-ip': '198.51.100.9' },
    })
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(logger.warn.mock.calls[1]![0]).toContain('without proving it came from a trusted proxy')
  })
})

describe('serveAddressesFromEnv', () => {
  it.each([
    { env: {}, baseURL: 'http://localhost:3000', apiPort: 8080, webPort: 3000 },
    { env: { WEB_PORT: '4000' }, baseURL: 'http://localhost:4000', apiPort: 8080, webPort: 4000 },
    {
      env: { BETTER_AUTH_URL: 'https://flows.example.com', PORT: '9090' },
      baseURL: 'https://flows.example.com',
      apiPort: 9090,
      webPort: 3000,
    },
    {
      env: { BETTER_AUTH_URL: '' },
      baseURL: 'http://localhost:3000',
      apiPort: 8080,
      webPort: 3000,
    },
    // Render sets PORT=10000 for the dashboard; API_PORT keeps the API off it.
    {
      env: { PORT: '10000', WEB_PORT: '10000', API_PORT: '8080' },
      baseURL: 'http://localhost:10000',
      apiPort: 8080,
      webPort: 10000,
    },
  ])('$env → $baseURL', ({ env, baseURL, apiPort, webPort }) => {
    expect(serveAddressesFromEnv(env)).toEqual({ apiPort, webPort, baseURL })
  })

  it.each([
    [{ PORT: '3000' }, "can't share port 3000"],
    [{ API_PORT: '4000', WEB_PORT: '4000' }, "can't share port 4000"],
    [{ API_PORT: 'eighty' }, 'API_PORT (or PORT) must be a port number'],
    [{ WEB_PORT: '70000' }, 'WEB_PORT must be a port number'],
  ])('refuses %o', (env, message) => {
    expect(() => serveAddressesFromEnv(env)).toThrow(message)
  })
})
