import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Miniflare } from 'miniflare'
import ts from 'typescript'

// The opener as workerd runs it: a fetch that upgrades, `accept()`, and events
// the server sent before the caller could attach a listener.
const opener = ts.transpileModule(
  readFileSync(fileURLToPath(new URL('../entry/worker-socket.ts', import.meta.url)), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText

const CLIENT = `
import { openWorkerSocket } from './worker-socket.js'
export default {
  async fetch(request) {
    const token = new URL(request.url).searchParams.get('token')
    try {
      const socket = await openWorkerSocket('wss://account.test/subscribe?cursor=1', {
        headers: { Authorization: 'Bearer ' + token },
        signal: new AbortController().signal,
      })
      const got = []
      await new Promise((resolve) => {
        socket.addEventListener('message', (event) => {
          got.push(event.data)
          if (got.length === 2) resolve()
        })
      })
      socket.close(1000)
      return Response.json({ got })
    } catch (error) {
      return Response.json({ error: error.message })
    }
  },
}`

const ACCOUNT = `
export default {
  fetch(request) {
    const url = new URL(request.url)
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('no upgrade', { status: 400 })
    if (request.headers.get('Authorization') !== 'Bearer tok') {
      return Response.json({ success: false }, { status: 403 })
    }
    const [client, server] = Object.values(new WebSocketPair())
    server.accept()
    // Sent at once, as the account sends an instance's history.
    server.send(JSON.stringify({ eventId: 1, type: 'workflow_running', path: url.pathname + url.search }))
    server.send(JSON.stringify({ eventId: 2, type: 'workflow_completed' }))
    return new Response(null, { status: 101, webSocket: client })
  },
}`

describe('openWorkerSocket on workerd', () => {
  let mf: Miniflare

  beforeAll(() => {
    mf = new Miniflare({
      workers: [
        {
          name: 'client',
          modules: [
            { type: 'ESModule', path: 'index.js', contents: CLIENT },
            { type: 'ESModule', path: 'worker-socket.js', contents: opener },
          ],
          compatibilityDate: '2026-07-01',
          // Every fetch the client makes lands on the stand-in account.
          outboundService: 'account',
        },
        {
          name: 'account',
          modules: [{ type: 'ESModule', path: 'index.js', contents: ACCOUNT }],
          compatibilityDate: '2026-07-01',
        },
      ],
    })
  })

  afterAll(async () => {
    await mf.dispose()
  })

  it('upgrades with the headers and delivers what the server sent straight after accepting', async () => {
    const response = await mf.dispatchFetch('http://client.test/?token=tok')
    expect(await response.json()).toEqual({
      got: [
        JSON.stringify({ eventId: 1, type: 'workflow_running', path: '/subscribe?cursor=1' }),
        JSON.stringify({ eventId: 2, type: 'workflow_completed' }),
      ],
    })
  })

  it('throws with the status when the upgrade is refused', async () => {
    const response = await mf.dispatchFetch('http://client.test/?token=wrong')
    expect(await response.json()).toEqual({ error: 'The socket was refused (403)' })
  })
})
