import { beforeEach, describe, expect, it, vi } from 'vitest'

// The Cloudflare Worker entry, with the SSR handler and the request context
// stubbed: what it hands the router and what it puts in the header.
const ssr = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request, opts: { context: { nonce: string } }) => Promise<Response>>(),
}))
vi.mock('@tanstack/react-start/server-entry', () => ({ default: ssr }))
// A plain build: no package states its instance or adds origins, whatever
// workspace this checkout is linked into.
vi.mock('virtual:awaitstep/extensions', () => ({
  default: [],
  instanceInfo: undefined,
  contentSecurity: undefined,
}))
vi.mock('../lib/cf-context', () => ({
  runWithCfContext: (_ctx: unknown, fn: () => unknown) => fn(),
}))

const { default: worker, createWebWorker } = await import('../worker')
const { Route: SandboxRoute } = await import('../routes/quick-test-sandbox[.]html')
const { QUICK_TEST_SANDBOX_POLICY, QUICK_TEST_SANDBOX_SRC, QUICK_TEST_SANDBOX_CACHE } =
  await import('../lib/ide/quick-test-sandbox-page')

/** The sandbox page's own server route handler, as Start would call it. */
const sandboxGet = (
  SandboxRoute.options as unknown as {
    server: { handlers: { GET: (ctx: { request: Request }) => Response | Promise<Response> } }
  }
).server.handlers.GET

function env(overrides: Record<string, unknown> = {}) {
  return {
    API: { fetch: vi.fn(async () => new Response('api')) },
    ...overrides,
  } as unknown as Parameters<typeof worker.fetch>[1]
}

function scriptSrc(response: Response): string | undefined {
  return response.headers
    .get('Content-Security-Policy')
    ?.split('; ')
    .find((directive) => directive.startsWith('script-src '))
}

beforeEach(() => {
  ssr.fetch.mockReset()
  ssr.fetch.mockImplementation(
    async (_request, opts) =>
      new Response(`<script nonce="${opts.context.nonce}"></script>`, {
        headers: { 'Content-Type': 'text/html' },
      }),
  )
})

describe('the web Worker’s page policy', () => {
  it('adds the origins an extensions package states, and none without one', async () => {
    const stated = createWebWorker(Date.now, undefined, {
      scripts: ['https://challenges.example.com'],
      frames: ['https://challenges.example.com'],
    })
    const response = await stated.fetch(new Request('https://app.test/sign-in'), env())
    expect(scriptSrc(response)).toMatch(/ https:\/\/challenges\.example\.com$/)
    expect(response.headers.get('Content-Security-Policy')).toContain(
      "frame-src 'self' https://challenges.example.com",
    )
    const plain = await worker.fetch(new Request('https://app.test/sign-in'), env())
    expect(plain.headers.get('Content-Security-Policy')).toContain("frame-src 'self';")
  })

  // The default export is made as the module loads. Cloudflare refuses a Worker that generates
  // random values, sets a timer or fetches there, and the upload fails.
  it('loads and makes the Worker without random values, timers or requests', async () => {
    const random = vi.spyOn(crypto, 'getRandomValues')
    const uuid = vi.spyOn(crypto, 'randomUUID')
    const timer = vi.spyOn(globalThis, 'setTimeout')
    const fetched = vi.spyOn(globalThis, 'fetch')
    try {
      // Loaded again, so what the module and its imports run as they load is watched too.
      vi.resetModules()
      const fresh = await import('../worker')
      fresh.createWebWorker(Date.now, undefined, { scripts: ['https://challenges.example.com'] })
      expect(random).not.toHaveBeenCalled()
      expect(uuid).not.toHaveBeenCalled()
      expect(timer).not.toHaveBeenCalled()
      expect(fetched).not.toHaveBeenCalled()
    } finally {
      for (const spy of [random, uuid, timer, fetched]) spy.mockRestore()
    }
  })

  it('refuses an origin that is no https origin when the Worker is made, not on every page', () => {
    expect(() => createWebWorker(Date.now, undefined, { scripts: ["'unsafe-inline'"] })).toThrow(
      /https origin/,
    )
  })

  it('hands the router the nonce it puts in the header', async () => {
    const response = await worker.fetch(new Request('https://app.example/acme'), env())
    const nonce = ssr.fetch.mock.calls[0]![1].context.nonce
    expect(scriptSrc(response)).toBe(`script-src 'self' 'nonce-${nonce}'`)
    expect(await response.text()).toBe(`<script nonce="${nonce}"></script>`)
  })

  it('never takes the nonce from the request', async () => {
    const response = await worker.fetch(
      new Request('https://app.example/acme', {
        headers: { 'x-csp-nonce': 'AAAAAAAAAAAAAAAAAAAAAA==', 'Content-Security-Policy': 'x' },
      }),
      env(),
    )
    expect(ssr.fetch.mock.calls[0]![1].context.nonce).not.toBe('AAAAAAAAAAAAAAAAAAAAAA==')
    expect(scriptSrc(response)).not.toContain('AAAAAAAAAAAAAAAAAAAAAA==')
  })

  it('gives every page a fresh nonce', async () => {
    await worker.fetch(new Request('https://app.example/a'), env())
    await worker.fetch(new Request('https://app.example/b'), env())
    const [first, second] = ssr.fetch.mock.calls.map(([, opts]) => opts.context.nonce)
    expect(first).not.toBe(second)
  })

  it('names the configured registry for node icons', async () => {
    const response = await worker.fetch(
      new Request('https://app.example/acme'),
      env({ REGISTRY_URL: 'https://icons.example.org/registry' }),
    )
    expect(response.headers.get('Content-Security-Policy')).toContain('https://icons.example.org')
  })

  it('names the registry chosen while running, asking the API at most every 30 seconds', async () => {
    let clock = 0
    let chosen: string | null = 'https://nodes.owner.example/reg'
    const api = vi.fn(async () => Response.json({ registryUrl: chosen }))
    const fresh = createWebWorker(() => clock)
    const bindings = env({ API: { fetch: api }, REGISTRY_URL: 'https://icons.example.org/r' })
    const policy = async () =>
      (await fresh.fetch(new Request('https://app.example/acme'), bindings)).headers.get(
        'Content-Security-Policy',
      )
    expect(await policy()).toContain('https://nodes.owner.example')
    chosen = null
    clock = 29_000
    expect(await policy()).toContain('https://nodes.owner.example')
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('https://api.internal/api/instance')
    clock = 30_000
    expect(await policy()).toContain('https://icons.example.org')
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('never asks the API when the package states its instance', async () => {
    const api = vi.fn(async () => Response.json({}))
    const stated = createWebWorker(Date.now, {
      features: [],
      disabled: [],
      registryUrl: 'https://nodes.cloud.example/reg',
      signInMethods: { github: true, google: true, emailLink: true },
    })
    const response = await stated.fetch(
      new Request('https://app.example/acme'),
      env({ API: { fetch: api } }),
    )
    expect(response.headers.get('Content-Security-Policy')).toContain('https://nodes.cloud.example')
    expect(api).not.toHaveBeenCalled()
  })

  it('keeps the quick-test sandbox page’s own policy and caching, from its real route', async () => {
    ssr.fetch.mockImplementation(async (request) => sandboxGet({ request }))
    const response = await worker.fetch(
      new Request(`https://app.example${QUICK_TEST_SANDBOX_SRC}`),
      env(),
    )
    expect(response.headers.get('Content-Security-Policy')).toBe(QUICK_TEST_SANDBOX_POLICY)
    expect(response.headers.get('Cache-Control')).toBe(QUICK_TEST_SANDBOX_CACHE)
    expect(await response.text()).toContain("window.origin === 'null'")
  })

  it('passes /api/ through to the API untouched', async () => {
    const bindings = env()
    const response = await worker.fetch(new Request('https://app.example/api/scope'), bindings)
    expect(await response.text()).toBe('api')
    expect(response.headers.has('Content-Security-Policy')).toBe(false)
    expect(ssr.fetch).not.toHaveBeenCalled()
  })
})
