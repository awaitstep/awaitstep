import { beforeEach, describe, expect, it, vi } from 'vitest'
import exa from '../../../nodes/exa/1.0.0/template.js'
import firecrawl from '../../../nodes/firecrawl/1.0.0/template.js'
import pinecone from '../../../nodes/pinecone/1.0.0/template.js'
import qdrant from '../../../nodes/qdrant/1.0.0/template.js'
import tavily from '../../../nodes/tavily/1.0.0/template.js'
import upstashVector from '../../../nodes/upstash-vector/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

// What every node that calls an outside service with a key must hold to,
// whichever service it is.
// With characters that are written another way inside an address or JSON.
const SECRET = 'a-long/secret+key='
const nodes = [
  ['Tavily', tavily, { action: 'Search', query: 'x' }, { TAVILY_API_KEY: SECRET }],
  ['Exa', exa, { action: 'Search', query: 'x' }, { EXA_API_KEY: SECRET }],
  [
    'Firecrawl',
    firecrawl,
    { action: 'Map', url: 'https://example.com' },
    { FIRECRAWL_API_KEY: SECRET },
  ],
  [
    'Pinecone',
    pinecone,
    { action: 'Query', vector: [0.1] },
    { PINECONE_API_KEY: SECRET, PINECONE_INDEX_HOST: 'docs-abc123.svc.aped-1234.pinecone.io' },
  ],
  [
    'Qdrant',
    qdrant,
    { action: 'Query', vector: [0.1], collection: 'docs' },
    { QDRANT_API_KEY: SECRET, QDRANT_URL: 'https://xyz.cloud.qdrant.io:6333' },
  ],
  [
    'Upstash Vector',
    upstashVector,
    { action: 'Query', vector: [0.1] },
    {
      UPSTASH_VECTOR_REST_TOKEN: SECRET,
      UPSTASH_VECTOR_REST_URL: 'https://apt-fox-1-vector.upstash.io',
    },
  ],
] as const

const cases = nodes.map(
  ([service, template, config, env]) =>
    [
      service,
      (secret: string = SECRET) =>
        (template as unknown as Template)({
          config,
          env: Object.fromEntries(
            Object.entries(env).map(([name, value]) => [name, value === SECRET ? secret : value]),
          ),
        }),
    ] as const,
)
const ANSWER = '"results":[],"matches":[],"result":[],"links":[]'

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Agent tool nodes', () => {
  it.each(cases)('%s does not follow a redirect', async (service, run) => {
    const fetchMock = mockFetch('', 307)
    await expect(run()).rejects.toThrow(
      `${service} answered with a redirect, which is not followed`,
    )
    expect(sent(fetchMock).redirect).toBe('manual')
  })

  it.each(cases)(
    '%s names itself in an error, keeps it short and leaves the key out',
    async (service, run) => {
      mockFetch({ error: `Bad key ${SECRET}. ${'x'.repeat(5000)}` }, 401)
      const error = (await run().catch((thrown: Error) => thrown)) as Error

      expect(error.message).toContain(`${service} API error (401): Bad key [redacted].`)
      expect(error.message.length).toBeLessThan(400)
    },
  )

  it.each(cases)(
    '%s keeps the key out of its output when the service repeats it back',
    async (_service, run) => {
      mockFetch({ echo: `Bearer ${SECRET}`, results: [], matches: [], result: [], links: [] })
      const output = JSON.stringify(await run())
      // The echo is in the output, so this fails if the key is not taken out of it.
      expect(output).toContain('Bearer [redacted]')
      expect(output).not.toContain(SECRET)
    },
  )

  it.each(cases)(
    '%s takes the key out however the service writes it back',
    async (_service, run) => {
      // The first letter as a JSON escape, and the key as it reads inside an address.
      const escaped = `\\u0061${SECRET.slice(1).replace('/', '\\/')}`
      mockFetch(
        `{"echo":"${escaped}","link":"https://x.test/?k=${encodeURIComponent(SECRET)}",${ANSWER}}`,
      )
      const output = JSON.stringify(await run())
      expect(output).toContain('[redacted]')
      expect(output).not.toContain(SECRET)
      expect(output).not.toContain(encodeURIComponent(SECRET))
    },
  )

  it.each(cases)(
    '%s refuses a key with a line break in it, without repeating it or calling anything',
    async (service, run) => {
      const fetchMock = mockFetch({})
      const error = (await run('first-line\nsecond-line-secret').catch(
        (thrown: Error) => thrown,
      )) as Error
      expect(error.message).toContain(`${service}: `)
      expect(error.message).toContain('has a space or a line break in it')
      expect(error.message).not.toContain('second-line-secret')
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it.each(cases)('%s does not repeat why a request could not be sent', async (service, run) => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError(`bad header: Bearer ${SECRET}`)) as never
    const error = (await run().catch((thrown: Error) => thrown)) as Error
    expect(error.message).toBe(`${service} could not be reached (TypeError)`)
  })

  it.each(cases)(
    '%s does not read an answer larger than a Worker can hold',
    async (service, run) => {
      mockFetch(`{"echo":"${'x'.repeat(13 * 1024 * 1024)}",${ANSWER}}`)
      await expect(run()).rejects.toThrow(`${service} answered with more than 12 MB`)
    },
  )

  it.each(cases)(
    '%s returns plain data, whatever names the service uses in its answer',
    async (_service, run) => {
      mockFetch(`{"__proto__":{"polluted":"yes"},${ANSWER}}`)
      const output = await run()
      expect((output.data as Record<string, unknown>).polluted).toBeUndefined()
    },
  )

  it.each([
    [
      'Tavily',
      { detail: [{ type: 'missing', loc: ['body', 'query'], msg: 'Field required' }] },
      'Tavily API error (422): Field required',
    ],
    ['Tavily', { detail: { error: 'Invalid API key' } }, 'Tavily API error (422): Invalid API key'],
    [
      'Pinecone',
      { error: { code: 'INVALID_ARGUMENT', message: 'Vector dimension 2 does not match' } },
      'Pinecone API error (422): Vector dimension 2 does not match',
    ],
    ['Pinecone', 'Not Found', 'Pinecone API error (422): Not Found'],
    [
      'Qdrant',
      { status: { error: 'Collection `docs` not found' } },
      'Qdrant API error (422): Collection `docs` not found',
    ],
    [
      'Firecrawl',
      { success: false, code: 'BAD_REQUEST', error: 'Invalid URL' },
      'Firecrawl API error (422): Invalid URL',
    ],
    [
      'Exa',
      { requestId: 'r1', error: 'Invalid type', tag: 'INVALID_REQUEST_BODY' },
      'Exa API error (422): Invalid type',
    ],
    [
      'Upstash Vector',
      { error: 'Unauthorized: wrong token', status: 401 },
      'Upstash Vector API error (422): Unauthorized: wrong token',
    ],
  ] as const)(
    '%s says why the service refused, in its own words',
    async (service, body, message) => {
      mockFetch(body, 422)
      const run = cases.find(([name]) => name === service)![1]
      const error = (await run().catch((thrown: Error) => thrown)) as Error
      expect(error.message).toBe(message)
    },
  )
})
