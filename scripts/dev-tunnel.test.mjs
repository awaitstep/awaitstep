import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createServer, request } from 'node:http'
import { connect } from 'node:net'
import {
  apiTarget,
  createForwarder,
  forwardedHeaders,
  isRunReport,
  MAX_REPORT_BYTES,
  quickTunnelUrl,
  reportRefusal,
  startTunnel,
  tunnelRequest,
  tunnelSkipped,
} from './dev-tunnel.mjs'

test('isRunReport passes only a POST to the run-report route', () => {
  for (const [method, url, expected] of [
    ['POST', '/api/run-reports', true],
    ['POST', '/api/run-reports/', false],
    ['POST', '//api/run-reports', false],
    ['POST', '/api/run-reports%2F..%2Fauth', false],
    ['POST', '/api/run-reports?x=1', false],
    ['GET', '/api/run-reports', false],
    ['POST', '/api/run-reports/../auth/sign-in', false],
    ['POST', '/api/health', false],
    ['POST', '/api/run-reportsX', false],
    ['POST', '/', false],
  ]) {
    assert.equal(isRunReport(method, url), expected, `${method} ${url}`)
  }
})

test('forwardedHeaders keeps only what a run report carries', () => {
  assert.deepEqual(
    forwardedHeaders({
      'content-type': 'application/json',
      'content-length': '2',
      'x-awaitstep-signature': 's',
      'x-awaitstep-timestamp': '1',
      'x-awaitstep-key': 'k',
      authorization: 'Bearer t',
      cookie: 'session=x',
      'x-awaitstep-client-ip': '1.2.3.4',
      'x-forwarded-for': '1.2.3.4',
      'cf-connecting-ip': '1.2.3.4',
      connection: 'x-secret',
      'x-secret': '1',
      host: 'x.trycloudflare.com',
    }),
    {
      'content-type': 'application/json',
      'content-length': '2',
      'x-awaitstep-signature': 's',
      'x-awaitstep-timestamp': '1',
      'x-awaitstep-key': 'k',
    },
  )
})

const SIGNED = {
  'x-awaitstep-signature': 'a'.repeat(64),
  'x-awaitstep-timestamp': '1765000000000',
  'x-awaitstep-key': 'run-key_1',
}

test('reportRefusal turns away what plainly isn’t a signed report, or is too long', () => {
  for (const [headers, status] of [
    [SIGNED, null],
    [{ ...SIGNED, 'content-length': String(MAX_REPORT_BYTES) }, null],
    [{ ...SIGNED, 'content-length': String(MAX_REPORT_BYTES + 1) }, 413],
    [{ ...SIGNED, 'content-length': 'x' }, 413],
    [{}, 401],
    [{ ...SIGNED, 'x-awaitstep-signature': 'nothex' }, 401],
    [{ ...SIGNED, 'x-awaitstep-timestamp': '1e9' }, 401],
    [{ ...SIGNED, 'x-awaitstep-key': 'a b' }, 401],
  ]) {
    assert.equal(reportRefusal(headers)?.status ?? null, status, JSON.stringify(headers))
  }
})

test('apiTarget reads the port as the dev entry does', () => {
  assert.deepEqual(apiTarget({}), { host: '127.0.0.1', port: 8080 })
  assert.deepEqual(apiTarget({ PORT: '9000' }), { host: '127.0.0.1', port: 9000 })
  assert.deepEqual(apiTarget({ API_PORT: '9100', PORT: '9000' }), { host: '127.0.0.1', port: 9100 })
})

test('tunnelSkipped says why an asked-for tunnel doesn’t start', () => {
  assert.equal(tunnelSkipped({}), null)
  assert.equal(tunnelSkipped({ RUN_REPORT_URL: 'https://x' }), 'RUN_REPORT_URL is set')
})

test('tunnelRequest takes --tunnel off the command, wherever it is', () => {
  for (const [argv, tunnel, args] of [
    [['turbo', 'run', 'dev'], false, ['turbo', 'run', 'dev']],
    [['turbo', 'run', 'dev', '--tunnel'], true, ['turbo', 'run', 'dev']],
    [
      ['turbo', 'run', 'dev', '--filter=@awaitstep/web...', '--tunnel'],
      true,
      ['turbo', 'run', 'dev', '--filter=@awaitstep/web...'],
    ],
    [['turbo', '--tunnel', 'run', 'dev'], true, ['turbo', 'run', 'dev']],
  ]) {
    assert.deepEqual(tunnelRequest(argv), { tunnel, args }, argv.join(' '))
  }
})

test('quickTunnelUrl takes a tunnel’s own address and never Cloudflare’s API', () => {
  for (const [text, url] of [
    [
      'https://tactics-orange-activities-lyric.trycloudflare.com',
      'https://tactics-orange-activities-lyric.trycloudflare.com',
    ],
    ['https://api.trycloudflare.com', null],
    ['https://api.trycloudflare.com/tunnel', null],
    ['http://a-b.trycloudflare.com', null],
    ['https://a-b.trycloudflare.com.evil.test', null],
    ['nope', null],
  ]) {
    assert.equal(quickTunnelUrl(text), url, text)
  }
})

/** A forwarder in front of a stand-in API that records what reaches it. */
async function withForwarder(run) {
  const seen = []
  const api = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body })
      res.writeHead(202, { 'content-type': 'application/json' }).end('{"ok":true}')
    })
  })
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve))
  const forwarder = createForwarder({ host: '127.0.0.1', port: api.address().port })
  await new Promise((resolve) => forwarder.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${forwarder.address().port}`
  try {
    await run(origin, seen)
  } finally {
    await new Promise((resolve) => forwarder.close(resolve))
    await new Promise((resolve) => api.close(resolve))
  }
}

test('the forwarder passes a run report on with its body, without forwarding headers', async () => {
  await withForwarder(async (origin, seen) => {
    const res = await fetch(`${origin}/api/run-reports`, {
      method: 'POST',
      headers: { ...SIGNED, 'content-type': 'application/json', 'x-forwarded-for': '9.9.9.9' },
      body: '{"run":1}',
    })
    assert.equal(res.status, 202)
    assert.equal(await res.text(), '{"ok":true}')
    assert.equal(seen.length, 1)
    assert.equal(seen[0].body, '{"run":1}')
    assert.equal(seen[0].headers['x-forwarded-for'], undefined)
  })
})

test('the forwarder answers 404 to everything else and never reaches the API', async () => {
  await withForwarder(async (origin, seen) => {
    for (const [method, path, status] of [
      ['GET', '/api/health', 404],
      ['POST', '/api/auth/sign-in/magic-link', 404],
      ['GET', '/api/run-reports', 404],
      ['POST', '/api/run-reports?x=1', 404],
      ['POST', '/api/run-reports', 401],
    ]) {
      const body = method === 'POST' ? '{}' : undefined
      const res = await fetch(`${origin}${path}`, { method, body })
      assert.equal(res.status, status, `${method} ${path}`)
    }
    assert.equal(seen.length, 0)
  })
})

/** A stand-in for the cloudflared package: its Tunnel is an emitter the test drives. */
function fakeLib() {
  const tunnel = new EventEmitter()
  tunnel.stopped = false
  tunnel.stop = () => {
    tunnel.stopped = true
    return true
  }
  const lib = {
    used: null,
    quick: 0,
    use: (path) => (lib.used = path),
    Tunnel: { quick: () => (lib.quick++, tunnel) },
  }
  return { lib, tunnel }
}

const quiet = { log: () => {}, env: {}, binary: async () => '/checked/cloudflared' }

/** Lets startTunnel find its binary before the test drives the tunnel. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

test('startTunnel answers with the address once the tunnel is connected', async () => {
  const { lib, tunnel } = fakeLib()
  const started = startTunnel('http://127.0.0.1:1', { ...quiet, lib })
  await settle()
  tunnel.emit('url', 'https://a-b.trycloudflare.com')
  tunnel.emit('connected', { id: '1', ip: '', location: '' })
  const result = await started
  assert.equal(result.url, 'https://a-b.trycloudflare.com')
  result.stop()
  assert.equal(tunnel.stopped, true)
})

test('startTunnel never takes Cloudflare’s API address from a failed request', async () => {
  const { lib, tunnel } = fakeLib()
  const started = startTunnel('http://127.0.0.1:1', { ...quiet, lib })
  await settle()
  tunnel.emit('url', 'https://api.trycloudflare.com')
  tunnel.emit('exit', 1, null)
  assert.equal(await started, null)
  assert.equal(tunnel.stopped, true)
})

test('startTunnel gives up when the tunnel never connects, and stops it', async () => {
  const { lib, tunnel } = fakeLib()
  let tracked = null
  const result = await startTunnel('http://127.0.0.1:1', {
    ...quiet,
    lib,
    waitMs: 20,
    track: (stop) => (tracked = stop),
  })
  assert.equal(result, null)
  assert.equal(typeof tracked, 'function')
  assert.equal(tunnel.stopped, true)
})

test('startTunnel logs a later error rather than throwing', async () => {
  const { lib, tunnel } = fakeLib()
  const logged = []
  const started = startTunnel('http://127.0.0.1:1', { ...quiet, lib, log: (l) => logged.push(l) })
  await settle()
  tunnel.emit('url', 'https://a-b.trycloudflare.com')
  tunnel.emit('connected', {})
  await started
  tunnel.emit('error', new Error('one'))
  tunnel.emit('error', new Error('two'))
  assert.deepEqual(logged, ['cloudflared: one', 'cloudflared: two'])
})

test('startTunnel runs the checked binary, never one it couldn’t check', async () => {
  const { lib, tunnel } = fakeLib()
  const started = startTunnel('http://127.0.0.1:1', { ...quiet, lib })
  await settle()
  tunnel.emit('url', 'https://a-b.trycloudflare.com')
  tunnel.emit('connected', {})
  await started
  assert.equal(lib.used, '/checked/cloudflared')

  const unchecked = fakeLib()
  const refused = await startTunnel('http://127.0.0.1:1', {
    ...quiet,
    lib: unchecked.lib,
    binary: async () => {
      throw new Error('the download doesn’t match its pinned hash')
    },
  })
  assert.equal(refused, null)
  assert.equal(unchecked.lib.quick, 0)
})

test('startTunnel uses CLOUDFLARED_BIN as it is, and never fetches over it', async () => {
  const { lib } = fakeLib()
  let fetched = 0
  const result = await startTunnel('http://127.0.0.1:1', {
    ...quiet,
    lib,
    env: { CLOUDFLARED_BIN: 'cloudflared' },
    binary: async () => (fetched++, '/x'),
    waitMs: 20,
  })
  assert.equal(result, null)
  assert.equal(fetched, 0)
  assert.equal(lib.used, null)
})

/** A forwarder in front of a stand-in API with its own handler. */
async function withApi(handler, run) {
  const api = createServer(handler)
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve))
  const forwarder = createForwarder({ host: '127.0.0.1', port: api.address().port })
  await new Promise((resolve) => forwarder.listen(0, '127.0.0.1', resolve))
  try {
    await run(forwarder.address().port)
  } finally {
    forwarder.closeAllConnections()
    api.closeAllConnections()
    await new Promise((resolve) => forwarder.close(resolve))
    await new Promise((resolve) => api.close(resolve))
  }
}

test('the forwarder keeps the query, names the API as the host, and says when it is down', async () => {
  let seen = null
  await withApi(
    (req, res) => {
      seen = { url: req.url, host: req.headers.host }
      res.end()
    },
    async (port) => {
      await fetch(`http://127.0.0.1:${port}/api/run-reports`, {
        method: 'POST',
        headers: SIGNED,
        body: '{}',
      })
    },
  )
  assert.equal(seen.url, '/api/run-reports')
  assert.match(seen.host, /^localhost:\d+$/)

  const forwarder = createForwarder({ host: '127.0.0.1', port: 1 })
  await new Promise((resolve) => forwarder.listen(0, '127.0.0.1', resolve))
  const res = await fetch(`http://127.0.0.1:${forwarder.address().port}/api/run-reports`, {
    method: 'POST',
    headers: SIGNED,
    body: '{}',
  })
  assert.equal(res.status, 502)
  await new Promise((resolve) => forwarder.close(resolve))
})

test('an answer the API cuts off midway is cut off for the caller too', async () => {
  await withApi(
    (req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.write('par')
      setTimeout(() => res.socket.destroy(), 20)
    },
    async (port) => {
      const ended = await new Promise((resolve) => {
        const req = request(
          { host: '127.0.0.1', port, method: 'POST', path: '/api/run-reports', headers: SIGNED },
          (res) => {
            res.on('data', () => {})
            res.on('end', () => resolve('end'))
            res.on('error', () => resolve('error'))
            res.on('aborted', () => resolve('aborted'))
          },
        )
        req.on('error', () => resolve('error'))
        req.end('{}')
        setTimeout(() => resolve('hung'), 2000)
      })
      assert.notEqual(ended, 'hung')
    },
  )
})

test('a caller that goes away mid-request takes the API’s request with it', async () => {
  let closed = false
  await withApi(
    (req) => {
      req.on('close', () => (closed = true))
      req.resume()
    },
    async (port) => {
      const socket = connect(port, '127.0.0.1')
      await new Promise((resolve) => socket.once('connect', resolve))
      const signed = Object.entries(SIGNED)
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join('')
      socket.write(
        `POST /api/run-reports HTTP/1.1\r\nHost: x\r\n${signed}Content-Length: 100\r\n\r\nabc`,
      )
      await new Promise((resolve) => setTimeout(resolve, 100))
      socket.destroy()
      for (let i = 0; i < 40 && !closed; i++) await new Promise((r) => setTimeout(r, 25))
    },
  )
  assert.equal(closed, true)
})
