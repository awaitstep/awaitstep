import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPublicFetch } from '../entry/public-fetch.js'
import { privateHostsFromEnv } from '../entry/serve-config.js'

let server: Server
let port: number
let hits = 0

beforeAll(async () => {
  server = createServer((req, res) => {
    hits++
    if (req.url === '/away') res.writeHead(302, { location: `http://127.0.0.1:${port}/` })
    res.end('here')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => void server.close())

const allowing = (hosts: string) =>
  createPublicFetch({ allows: privateHostsFromEnv({ NOTIFICATION_PRIVATE_HOSTS: hosts }) })

describe('a private address', () => {
  it.each(['127.0.0.1', 'localhost', '[::1]', '[::ffff:127.0.0.1]', '2130706433', '0x7f.1'])(
    'is refused as %s',
    async (host) => {
      hits = 0
      const error = await createPublicFetch()(`http://${host}:${port}/`).catch((e: unknown) => e)
      expect((error as { cause?: Error }).cause?.name).toBe('PrivateAddressError')
      expect(hits).toBe(0)
    },
  )

  it('is reached on a host the install allows, and only on the port it names', async () => {
    expect(await (await allowing('other.lan, 127.0.0.1')(`http://127.0.0.1:${port}/`)).text()).toBe(
      'here',
    )
    expect((await allowing(`127.0.0.1:${port}`)(`http://127.0.0.1:${port}/`)).status).toBe(200)
    await expect(allowing('127.0.0.1:1')(`http://127.0.0.1:${port}/`)).rejects.toThrow()
    await expect(allowing('127.0.0.1')(`http://localhost:${port}/`)).rejects.toThrow()
  })

  it('is not followed to from an allowed host', async () => {
    expect((await allowing('127.0.0.1')(`http://127.0.0.1:${port}/away`)).status).toBe(302)
  })
})

it.each(['http://ntfy.lan', 'ntfy.lan/topic', 'user@ntfy.lan', 'ntfy.lan:x'])(
  'refuses to start with %s as an allowed host',
  (entry) => {
    expect(() => privateHostsFromEnv({ NOTIFICATION_PRIVATE_HOSTS: entry })).toThrow(entry)
  },
)
