// Runs a dev command, with a public address for run reports when asked.
//
//   node scripts/dev-tunnel.mjs <command> [args…] [--tunnel]
//
// `pnpm web:dev --tunnel` (or `pnpm dev --tunnel`): pnpm hands `--tunnel` on,
// and it is taken off before the command runs. Without it, the command just runs.
//
// A workflow deployed from `pnpm dev` reports each run back to the app, and
// Cloudflare can't reach localhost, so its runs stay Queued. This starts a
// Cloudflare quick tunnel (no account needed) in front of a small forwarder
// that passes on run reports and nothing else, then runs the command with
// RUN_REPORT_URL set to the tunnel's address. The dev API itself (sign-in,
// the OAuth stand-in) is never on the internet.
//
// Skipped when RUN_REPORT_URL is already set (your own tunnel or domain). If
// the tunnel can't start, the command runs without it.

import { spawn } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { constants } from 'node:os'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ensureCloudflared } from './cloudflared-binary.mjs'

/** The one route the forwarder passes on: where a deployed workflow reports its runs. */
export const RUN_REPORTS_PATH = '/api/run-reports'

/** How long to wait for the tunnel to connect before going on without it. */
export const TUNNEL_WAIT_MS = 30_000

/** The repository root, under whose node_modules the checked binary is kept. */
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/** How long finding (or the one-time download of) cloudflared may take before dev goes on without it. */
export const DOWNLOAD_WAIT_MS = 120_000

/** How long a SIGINT sent to this process alone waits for the command to end before passing it on. */
export const SIGINT_GRACE_MS = 1_500

/** The headers a run report carries: nothing else reaches the API from the internet. */
const FORWARDED_HEADERS = new Set([
  'content-type',
  'content-length',
  'user-agent',
  'x-awaitstep-signature',
  'x-awaitstep-timestamp',
  'x-awaitstep-key',
  // Marks a function's report of its own run; without it the API reads the body as a workflow's.
  'x-awaitstep-report',
])

/** Hop-by-hop headers (RFC 9110), never passed back. */
const DROPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** The API reads no more of a report than this (`DELIVERY_BODY_BYTES`); a longer one stops here. */
export const MAX_REPORT_BYTES = 600 * 1024

/** How long a report may take to arrive or be answered before it is dropped. */
export const REPORT_TIMEOUT_MS = 30_000

/** Whether the forwarder passes this request on: a POST to the run-report route, nothing else. */
export function isRunReport(method, url) {
  return method === 'POST' && url === RUN_REPORTS_PATH
}

/**
 * Why a run report is turned away before it reaches the API, or null. Only
 * the shape is checked here (the API checks the signature): a request that
 * plainly isn't one, or is longer than the API reads, never costs it anything.
 */
export function reportRefusal(headers) {
  const signature = headers['x-awaitstep-signature']
  const timestamp = headers['x-awaitstep-timestamp']
  const key = headers['x-awaitstep-key']
  const signed =
    typeof signature === 'string' &&
    /^[0-9a-f]{64}$/.test(signature) &&
    typeof timestamp === 'string' &&
    /^\d{1,15}$/.test(timestamp) &&
    typeof key === 'string' &&
    /^[A-Za-z0-9_-]{1,2048}$/.test(key)
  if (!signed) return { status: 401, text: 'Unauthorized' }
  const length = headers['content-length']
  if (length !== undefined && !(Number(length) <= MAX_REPORT_BYTES)) {
    return { status: 413, text: 'The delivery is too long.' }
  }
  return null
}

function headersWhere(headers, keep) {
  const out = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && keep(name.toLowerCase())) out[name] = value
  }
  return out
}

/** The request's headers as the API should see them: only those a run report carries. */
export function forwardedHeaders(headers) {
  return headersWhere(headers, (name) => FORWARDED_HEADERS.has(name))
}

/** Where the dev API listens, as its entry reads it. */
export function apiTarget(env) {
  const port = Number(env.API_PORT || env.PORT || 8080)
  return { host: '127.0.0.1', port }
}

/** The flag that asks for a tunnel. */
export const TUNNEL_FLAG = '--tunnel'

/** The command's own arguments, and whether `--tunnel` was among them. */
export function tunnelRequest(argv) {
  return {
    tunnel: argv.includes(TUNNEL_FLAG),
    args: argv.filter((arg) => arg !== TUNNEL_FLAG),
  }
}

/** Why an asked-for tunnel doesn't start, or null when it should. */
export function tunnelSkipped(env) {
  return env.RUN_REPORT_URL ? 'RUN_REPORT_URL is set' : null
}

/**
 * The tunnel's own address, or null. cloudflared prints Cloudflare's API
 * address (`api.trycloudflare.com`) when asking for a tunnel fails, and that
 * must never become where runs report.
 */
export function quickTunnelUrl(text) {
  let url
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const ok =
    url.protocol === 'https:' &&
    /^[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com$/.test(url.hostname) &&
    url.pathname === '/' &&
    !url.search
  return ok ? url.origin : null
}

/** The forwarder: run reports go to the API, anything else gets a 404. */
export function createForwarder(target) {
  const server = createServer((req, res) => {
    if (!isRunReport(req.method, req.url)) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
      return
    }
    const refusal = reportRefusal(req.headers)
    if (refusal) {
      res.writeHead(refusal.status, { 'content-type': 'text/plain', connection: 'close' })
      res.end(refusal.text)
      req.resume()
      return
    }
    const upstream = httpRequest(
      {
        host: target.host,
        port: target.port,
        method: 'POST',
        path: RUN_REPORTS_PATH,
        timeout: REPORT_TIMEOUT_MS,
        headers: { ...forwardedHeaders(req.headers), host: `localhost:${target.port}` },
      },
      (answer) => {
        res.writeHead(
          answer.statusCode ?? 502,
          headersWhere(answer.headers, (name) => !DROPPED_RESPONSE_HEADERS.has(name)),
        )
        // An answer cut off midway is cut off here too, never left hanging.
        pipeline(answer, res, () => {})
      },
    )
    upstream.on('timeout', () => upstream.destroy(new Error('timed out')))
    upstream.on('error', () => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      res.writeHead(502, { 'content-type': 'text/plain' }).end('The API is not answering')
    })
    // A caller that goes away mid-request takes the API's request with it.
    pipeline(req, upstream, (error) => {
      if (error) upstream.destroy()
    })
  })
  // Anyone with the address can call it: slow or many callers are cut off.
  server.requestTimeout = REPORT_TIMEOUT_MS
  server.headersTimeout = 10_000
  server.maxConnections = 64
  return server
}

/**
 * Starts the quick tunnel to `origin` with the `cloudflared` package `lib`
 * running the binary `binary` resolves to (unless CLOUDFLARED_BIN names one);
 * resolves to its address and a stop once it is connected, or null. `track`
 * gets the stop as soon as cloudflared runs, so an exit while it connects
 * can still stop it.
 */
export async function startTunnel(
  origin,
  { lib, binary, env = process.env, log, track = () => {}, waitMs = TUNNEL_WAIT_MS },
) {
  // A binary named in CLOUDFLARED_BIN is the developer's own and used as it
  // is; otherwise the pinned release, checked against its hash.
  if (!env.CLOUDFLARED_BIN) {
    let timer
    try {
      const path = await Promise.race([
        binary(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('it took too long')), DOWNLOAD_WAIT_MS)
        }),
      ])
      lib.use(path)
    } catch (error) {
      log(`No cloudflared to run (${error.message}): runs on Cloudflare won’t report here.`)
      return null
    } finally {
      clearTimeout(timer)
    }
  }
  let tunnel
  try {
    tunnel = lib.Tunnel.quick(origin)
  } catch (error) {
    log(`Could not start cloudflared (${error.message}): runs on Cloudflare won’t report here.`)
    return null
  }
  let stopping = false
  let started = false
  const stop = () => {
    stopping = true
    try {
      tunnel.stop()
    } catch {
      // Already gone.
    }
  }
  track(stop)
  // Errors after startup are logged, never thrown: dev keeps running without reports.
  tunnel.on('error', (error) => {
    if (started && !stopping) log(`cloudflared: ${error.message}`)
  })
  const url = await new Promise((resolve) => {
    let address = null
    let connected = false
    const timer = setTimeout(() => done(null), waitMs)
    function done(value) {
      clearTimeout(timer)
      resolve(value)
    }
    tunnel.on('url', (text) => {
      address ??= quickTunnelUrl(text)
      if (address && connected) done(address)
    })
    tunnel.once('connected', () => {
      connected = true
      if (address) done(address)
    })
    tunnel.once('exit', () => done(null))
    tunnel.once('error', () => done(null))
  })
  if (!url) {
    stop()
    log('The tunnel did not start: runs on Cloudflare won’t report here.')
    return null
  }
  started = true
  tunnel.once('exit', () => {
    if (!stopping)
      log('The tunnel closed: runs on Cloudflare won’t report here until dev restarts.')
  })
  return { url, stop }
}

const print = (line) => process.stderr.write(`[dev-tunnel] ${line}\n`)

const exitCodeOf = (signal) => 128 + (constants.signals[signal] ?? 0)

async function main() {
  const { tunnel: wanted, args: argv } = tunnelRequest(process.argv.slice(2))
  const [command, ...args] = argv
  if (!command) {
    print('usage: node scripts/dev-tunnel.mjs <command> [args…] [--tunnel]')
    process.exit(2)
  }
  const env = { ...process.env }
  const cleanups = []
  const cleanUp = () => cleanups.splice(0).forEach((cleanup) => cleanup())
  let child = null

  // Set before the tunnel starts, so a signal during the wait leaves nothing behind.
  // Ctrl-C already reaches the whole process group, so a SIGINT is passed on
  // only when the command hasn't ended by itself shortly after.
  process.on('exit', cleanUp)
  process.on('SIGINT', () => {
    cleanUp()
    if (!child) process.exit(exitCodeOf('SIGINT'))
    setTimeout(() => child.exitCode === null && child.kill('SIGINT'), SIGINT_GRACE_MS).unref()
  })
  for (const signal of ['SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      cleanUp()
      if (!child) process.exit(exitCodeOf(signal))
      child.kill(signal)
    })
  }

  const skipped = wanted ? tunnelSkipped(env) : 'not asked'
  if (skipped === 'not asked') {
    // Just the command, as if this script weren't here.
  } else if (skipped) {
    print(`No tunnel: ${skipped}.`)
  } else {
    const forwarder = createForwarder(apiTarget(env))
    const listening = await new Promise((resolve) => {
      forwarder.once('error', () => resolve(false))
      forwarder.listen(0, '127.0.0.1', () => resolve(true))
    })
    if (!listening) {
      print('Could not start the run-report forwarder: runs on Cloudflare won’t report here.')
    } else {
      cleanups.push(() => forwarder.close())
      const { port } = forwarder.address()
      let lib = null
      try {
        lib = await import('cloudflared')
      } catch {
        print('cloudflared is not installed (pnpm install): runs on Cloudflare won’t report here.')
      }
      const tunnel = lib
        ? await startTunnel(`http://127.0.0.1:${port}`, {
            lib,
            binary: () => ensureCloudflared({ root: ROOT, log: print }),
            log: print,
            track: (stop) => cleanups.push(stop),
          })
        : null
      if (tunnel) {
        env.RUN_REPORT_URL = tunnel.url
        print(
          `Run reports: ${tunnel.url} (only ${RUN_REPORTS_PATH} is reachable). Deploy again to use it.`,
        )
      } else {
        cleanUp()
      }
    }
  }

  child = spawn(command, args, { stdio: 'inherit', env, shell: process.platform === 'win32' })
  child.on('exit', (code, signal) => {
    cleanUp()
    process.exit(code ?? exitCodeOf(signal))
  })
  child.on('error', (error) => {
    cleanUp()
    print(`Could not run ${command}: ${error.message}`)
    process.exit(1)
  })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
