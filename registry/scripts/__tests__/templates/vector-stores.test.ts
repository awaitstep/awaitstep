import { beforeEach, describe, expect, it, vi } from 'vitest'
import pinecone from '../../../nodes/pinecone/1.0.0/template.js'
import qdrant from '../../../nodes/qdrant/1.0.0/template.js'
import upstashVector from '../../../nodes/upstash-vector/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

// The three stores take the same settings and return the same outputs. Where
// they differ is tested apart: Qdrant ids are whole numbers or UUIDs and it has a
// collection where the others have a namespace; Upstash's filter is text.
const A = '0b1a2c3d-4e5f-4071-8293-a4b5c6d7e8f9'
const B = '1c2b3d4e-5f60-4172-9384-b5c6d7e8f9a0'
const PINECONE_ENV = {
  PINECONE_API_KEY: 'pinecone-secret-key',
  PINECONE_INDEX_HOST: 'docs-abc123.svc.aped-1234.pinecone.io',
}
const QDRANT_ENV = {
  QDRANT_API_KEY: 'qdrant-secret-key',
  QDRANT_URL: 'https://xyz.cloud.qdrant.io:6333/',
}
const UPSTASH_ENV = {
  UPSTASH_VECTOR_REST_TOKEN: 'upstash-secret-token',
  UPSTASH_VECTOR_REST_URL: 'https://apt-fox-1234-eu1-vector.upstash.io',
}
const PINECONE = 'https://docs-abc123.svc.aped-1234.pinecone.io'
const QDRANT = 'https://xyz.cloud.qdrant.io:6333/collections/docs/points'
const UPSTASH = 'https://apt-fox-1234-eu1-vector.upstash.io'

const stores = {
  Pinecone: {
    run: pinecone as unknown as Template,
    env: PINECONE_ENV,
    place: { namespace: 'notes' },
  },
  Qdrant: { run: qdrant as unknown as Template, env: QDRANT_ENV, place: { collection: 'docs' } },
  'Upstash Vector': {
    run: upstashVector as unknown as Template,
    env: UPSTASH_ENV,
    place: { namespace: 'notes' },
  },
}
type Store = keyof typeof stores
const ask = (store: Store, config: Record<string, unknown>, env?: Record<string, string>) =>
  stores[store].run({
    config: { ...stores[store].place, ...config },
    env: env ?? stores[store].env,
  })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Vector stores: Upsert', () => {
  const vectors = [
    { id: A, values: [0.1, 0.2], metadata: { text: 'Hello' } },
    // Written a store's own way: read all the same.
    { id: B, vector: [0.3, 0.4], payload: { text: 'World' } },
  ]

  it.each([
    [
      'Pinecone',
      { upsertedCount: 2 },
      'POST',
      `${PINECONE}/vectors/upsert`,
      { 'Api-Key': 'pinecone-secret-key', 'X-Pinecone-Api-Version': '2026-10' },
      {
        vectors: [
          { id: A, values: [0.1, 0.2], metadata: { text: 'Hello' } },
          { id: B, values: [0.3, 0.4], metadata: { text: 'World' } },
        ],
        namespace: 'notes',
      },
    ],
    [
      'Qdrant',
      { result: { status: 'completed' }, status: 'ok' },
      'PUT',
      `${QDRANT}?wait=true`,
      { 'api-key': 'qdrant-secret-key' },
      {
        points: [
          { id: A, vector: [0.1, 0.2], payload: { text: 'Hello' } },
          { id: B, vector: [0.3, 0.4], payload: { text: 'World' } },
        ],
      },
    ],
    [
      'Upstash Vector',
      { result: 'Success' },
      'POST',
      `${UPSTASH}/upsert/notes`,
      { Authorization: 'Bearer upstash-secret-token' },
      [
        { id: A, vector: [0.1, 0.2], metadata: { text: 'Hello' } },
        { id: B, vector: [0.3, 0.4], metadata: { text: 'World' } },
      ],
    ],
  ] as const)(
    '%s stores the shared shape its own way',
    async (store, reply, method, url, headers, body) => {
      const fetchMock = mockFetch(reply)
      const output = await ask(store, { action: 'Upsert', vectors: JSON.stringify(vectors) })

      const request = sent(fetchMock)
      expect(request.method).toBe(method)
      expect(request.url).toBe(url)
      expect(request.headers).toMatchObject(headers)
      expect(request.body).toEqual(body)
      expect(output).toMatchObject({ matches: [], vectors: [], count: 2 })
    },
  )
})

describe('Vector stores: Query', () => {
  it.each([
    [
      'Pinecone',
      { filter: '{"genre":{"$eq":"news"}}' },
      { matches: [{ id: A, score: 0.9, metadata: { text: 'Hello' } }], namespace: 'notes' },
      `${PINECONE}/query`,
      {
        vector: [0.1, 0.2],
        topK: 3,
        includeMetadata: true,
        includeValues: false,
        namespace: 'notes',
        filter: { genre: { $eq: 'news' } },
      },
    ],
    [
      'Qdrant',
      { filter: { must: [{ key: 'genre', match: { value: 'news' } }] } },
      {
        result: { points: [{ id: A, score: 0.9, payload: { text: 'Hello' } }] },
        status: 'ok',
      },
      `${QDRANT}/query`,
      {
        query: [0.1, 0.2],
        limit: 3,
        with_payload: true,
        with_vector: false,
        filter: { must: [{ key: 'genre', match: { value: 'news' } }] },
      },
    ],
    [
      'Upstash Vector',
      { filter: "genre = 'news'" },
      { result: [{ id: A, score: 0.9, metadata: { text: 'Hello' } }] },
      `${UPSTASH}/query/notes`,
      {
        vector: [0.1, 0.2],
        topK: 3,
        includeMetadata: true,
        includeVectors: false,
        filter: "genre = 'news'",
      },
    ],
  ] as const)(
    '%s finds the nearest and returns them in the shared shape',
    async (store, extra, reply, url, body) => {
      const fetchMock = mockFetch(reply)
      const output = await ask(store, { action: 'Query', vector: [0.1, 0.2], topK: 3, ...extra })

      const request = sent(fetchMock)
      expect(request.url).toBe(url)
      expect(request.body).toEqual(body)
      expect(output).toMatchObject({
        matches: [{ id: A, score: 0.9, metadata: { text: 'Hello' } }],
        vectors: [],
        count: 1,
      })
    },
  )
})

describe('Vector stores: Fetch and Delete', () => {
  it.each([
    [
      'Pinecone',
      { vectors: { A: { id: A, values: [0.1], metadata: { text: 'Hello' } } } },
      'GET',
      `${PINECONE}/vectors/fetch?ids=${A}&ids=${B}&namespace=notes`,
      undefined,
    ],
    [
      'Qdrant',
      { result: [{ id: A, vector: [0.1], payload: { text: 'Hello' } }] },
      'POST',
      QDRANT,
      { ids: [A, B], with_payload: true, with_vector: true },
    ],
    [
      'Upstash Vector',
      { result: [{ id: A, vector: [0.1], metadata: { text: 'Hello' } }, null] },
      'POST',
      `${UPSTASH}/fetch/notes`,
      { ids: [A, B], includeMetadata: true, includeVectors: true },
    ],
  ] as const)(
    '%s fetches by id, with the numbers when asked',
    async (store, reply, method, url, body) => {
      const fetchMock = mockFetch(reply)
      const output = await ask(store, { action: 'Fetch', ids: [A, B], includeValues: true })

      const request = sent(fetchMock)
      expect(request.method).toBe(method)
      expect(request.url).toBe(url)
      expect(request.body).toEqual(body)
      expect(output).toMatchObject({
        matches: [],
        vectors: [{ id: A, values: [0.1], metadata: { text: 'Hello' } }],
        count: 1,
      })
    },
  )

  it.each([
    ['Pinecone', {}, `${PINECONE}/vectors/delete`, { ids: [A], namespace: 'notes' }],
    ['Qdrant', { result: { status: 'completed' } }, `${QDRANT}/delete?wait=true`, { points: [A] }],
    // Upstash says how many it found; the count is how many were asked, as in the others.
    ['Upstash Vector', { result: { deleted: 0 } }, `${UPSTASH}/delete/notes`, { ids: [A] }],
  ] as const)('%s deletes by id, given one id as text', async (store, reply, url, body) => {
    const fetchMock = mockFetch(reply)
    const output = await ask(store, { action: 'Delete', ids: A })

    const request = sent(fetchMock)
    expect(request.method).toBe('POST')
    expect(request.url).toBe(url)
    expect(request.body).toEqual(body)
    expect(output).toMatchObject({ count: 1 })
  })
})

describe('Vector stores: ids', () => {
  it.each([
    ['a number typed as text', '42', [42]],
    ['a list typed as text', '[42, "7"]', [42, 7]],
    ['one id in quotes', `"${A}"`, [A]],
  ])('Qdrant sends %s as the number or UUID it takes', async (_what, ids, points) => {
    const fetchMock = mockFetch({ result: { status: 'completed' } })
    await ask('Qdrant', { action: 'Delete', ids })
    expect(sent(fetchMock).body).toEqual({ points })
  })

  it('Qdrant refuses a number too large to send exactly, rather than send a different one', async () => {
    const fetchMock = mockFetch({})
    await expect(ask('Qdrant', { action: 'Delete', ids: '9007199254740993' })).rejects.toThrow(
      'too large a number to send exactly',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('Qdrant stores a vector whose id is a number typed as text under that number', async () => {
    const fetchMock = mockFetch({ result: { status: 'completed' } })
    await ask('Qdrant', { action: 'Upsert', vectors: [{ id: '42', values: [0.1] }] })
    expect(sent(fetchMock).body).toEqual({ points: [{ id: 42, vector: [0.1] }] })
  })

  it.each(['Pinecone', 'Upstash Vector'] as const)(
    '%s keeps an id as text, a number included',
    async (store) => {
      const fetchMock = mockFetch({})
      await ask(store, { action: 'Delete', ids: [42, '7'], namespace: '' })
      expect(sent(fetchMock).body).toEqual({ ids: ['42', '7'] })
    },
  )

  it('returns ids as text from every store, so a later node reads one type', async () => {
    mockFetch({ result: { points: [{ id: 42, score: 0.5, payload: null }] } })
    const output = await ask('Qdrant', { action: 'Query', vector: [0.1] })
    expect(output.matches).toEqual([{ id: '42', metadata: null, score: 0.5 }])
  })

  it('Pinecone writes each id into the address as one piece', async () => {
    const fetchMock = mockFetch({ vectors: {} })
    await ask('Pinecone', { action: 'Fetch', ids: ['a b&c', 'x/../y?z'] })
    expect(sent(fetchMock).url).toBe(
      `${PINECONE}/vectors/fetch?ids=a%20b%26c&ids=x%2F..%2Fy%3Fz&namespace=notes`,
    )
  })
})

describe('Vector stores: what fits a step', () => {
  const big = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `doc-${index}`,
        { id: `doc-${index}`, values: Array.from({ length: 1536 }, () => 0.123456789012345) },
      ]),
    )
  const ids = (count: number) => Array.from({ length: count }, (_, index) => `doc-${index}`)

  it('returns each vector once: the numbers are not repeated under data', async () => {
    mockFetch({ vectors: big(20), namespace: 'notes', usage: { readUnits: 1 } })
    const output = await ask('Pinecone', { action: 'Fetch', ids: ids(20), includeValues: true })

    expect(output.count).toBe(20)
    expect(output.data).toEqual({ namespace: 'notes', usage: { readUnits: 1 } })
    expect(new TextEncoder().encode(JSON.stringify(output)).length).toBeLessThan(900_000)
  })

  it('leaves the numbers out unless asked, whatever the store sends', async () => {
    mockFetch({ vectors: big(2) })
    const output = await ask('Pinecone', { action: 'Fetch', ids: ids(2) })
    expect(output.vectors).toEqual([
      { id: 'doc-0', metadata: null },
      { id: 'doc-1', metadata: null },
    ])
  })

  it('says why, when the answer is too large for one step', async () => {
    mockFetch({ vectors: big(100) })
    await expect(
      ask('Pinecone', { action: 'Fetch', ids: ids(100), includeValues: true }),
    ).rejects.toThrow('Pinecone: the answer is too large for one step')
  })
})

describe('Vector stores: where the key may be sent', () => {
  it.each([
    ['Pinecone', 'PINECONE_INDEX_HOST', ''],
    ['Pinecone', 'PINECONE_INDEX_HOST', 'https://evil.example'],
    ['Pinecone', 'PINECONE_INDEX_HOST', 'http://docs-abc123.svc.aped-1234.pinecone.io'],
    ['Pinecone', 'PINECONE_INDEX_HOST', 'https://docs.pinecone.io.evil.example'],
    ['Pinecone', 'PINECONE_INDEX_HOST', 'https://user:pass@docs-abc123.svc.aped-1234.pinecone.io'],
    ['Pinecone', 'PINECONE_INDEX_HOST', 'docs-abc123.svc.aped-1234.pinecone.io@evil.example'],
    ['Qdrant', 'QDRANT_URL', ''],
    ['Qdrant', 'QDRANT_URL', 'xyz.cloud.qdrant.io'],
    ['Qdrant', 'QDRANT_URL', 'http://xyz.cloud.qdrant.io:6333'],
    ['Qdrant', 'QDRANT_URL', 'http://169.254.169.254'],
    ['Qdrant', 'QDRANT_URL', 'http://localhost.evil.example:6333'],
    ['Qdrant', 'QDRANT_URL', 'http://0.0.0.0:6333'],
    ['Qdrant', 'QDRANT_URL', 'https://user:pass@xyz.cloud.qdrant.io'],
    ['Qdrant', 'QDRANT_URL', 'https://xyz.cloud.qdrant.io/?x=1'],
    ['Upstash Vector', 'UPSTASH_VECTOR_REST_URL', ''],
    ['Upstash Vector', 'UPSTASH_VECTOR_REST_URL', 'https://evil.example'],
    ['Upstash Vector', 'UPSTASH_VECTOR_REST_URL', 'http://apt-fox-1234-eu1-vector.upstash.io'],
    ['Upstash Vector', 'UPSTASH_VECTOR_REST_URL', 'https://x.upstash.io@evil.example'],
  ] as const)(
    '%s refuses %s = "%s" before sending the key anywhere',
    async (store, name, address) => {
      const fetchMock = mockFetch({})
      await expect(
        ask(store, { action: 'Delete', ids: A }, { ...stores[store].env, [name]: address }),
      ).rejects.toThrow(`${name} must be`)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it.each(['http://127.0.0.1:6333', 'http://[::1]:6333'])(
    'Qdrant takes %s, a store on this machine',
    async (address) => {
      const fetchMock = mockFetch({ result: { status: 'completed' } })
      await ask('Qdrant', { action: 'Delete', ids: 7 }, { ...QDRANT_ENV, QDRANT_URL: address })
      expect(sent(fetchMock).url).toBe(`${address}/collections/docs/points/delete?wait=true`)
    },
  )

  it.each([
    ['Qdrant', { collection: '.' }, 'Collection cannot be . or ..'],
    ['Qdrant', { collection: '..' }, 'Collection cannot be . or ..'],
    ['Upstash Vector', { namespace: '.' }, 'Namespace cannot be . or ..'],
    ['Upstash Vector', { namespace: '..' }, 'Namespace cannot be . or ..'],
  ] as const)(
    '%s refuses %o, which would move the request to another path',
    async (store, place, message) => {
      const fetchMock = mockFetch({})
      await expect(ask(store, { action: 'Delete', ids: A, ...place })).rejects.toThrow(message)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('Pinecone writes a namespace into the address as one piece', async () => {
    const fetchMock = mockFetch({ vectors: {} })
    await ask('Pinecone', { action: 'Fetch', ids: A, namespace: 'a&deleteAll=true#x' })
    expect(sent(fetchMock).url).toBe(
      `${PINECONE}/vectors/fetch?ids=${A}&namespace=a%26deleteAll%3Dtrue%23x`,
    )
  })

  it('Qdrant takes plain http for a store on this machine', async () => {
    const fetchMock = mockFetch({ result: { status: 'completed' } })
    await ask(
      'Qdrant',
      { action: 'Delete', ids: 7 },
      { ...QDRANT_ENV, QDRANT_URL: 'http://localhost:6333' },
    )

    const request = sent(fetchMock)
    expect(request.url).toBe('http://localhost:6333/collections/docs/points/delete?wait=true')
    expect(request.body).toEqual({ points: [7] })
  })

  it('writes a collection or namespace into the address as one piece', async () => {
    const qdrantMock = mockFetch({ result: [] })
    await ask('Qdrant', { action: 'Fetch', ids: A, collection: '../aliases?x' })
    expect(sent(qdrantMock).url).toBe(
      'https://xyz.cloud.qdrant.io:6333/collections/..%2Faliases%3Fx/points',
    )

    const upstashMock = mockFetch({ result: [] })
    await ask('Upstash Vector', { action: 'Fetch', ids: A, namespace: '../reset' })
    expect(sent(upstashMock).url).toBe(`${UPSTASH}/fetch/..%2Freset`)
  })
})

describe('Vector stores: what they refuse', () => {
  const refusals = [
    [
      'vectors that are not a list',
      { action: 'Upsert', vectors: '{"id":"a"}' },
      'Vectors must be a list',
    ],
    [
      'a vector with no id',
      { action: 'Upsert', vectors: [{ values: [0.1] }] },
      'every vector needs an id',
    ],
    [
      'values that are not numbers',
      { action: 'Upsert', vectors: [{ id: 'a', values: ['x'] }] },
      'must be a list of numbers',
    ],
    ['a query with no vector', { action: 'Query', vector: '' }, 'Vector must be a list of numbers'],
    [
      'more results than a thousand',
      { action: 'Query', vector: [0.1], topK: 1e9 },
      'Results must be a whole number from 1 to 1000',
    ],
    ['no ids', { action: 'Delete', ids: '[]' }, 'give at least one id'],
    ['ids that are not a list', { action: 'Delete', ids: '{"id":"a"}' }, 'Ids must be a list'],
    [
      'more than 100 ids to fetch',
      { action: 'Fetch', ids: Array.from({ length: 101 }, (_, index) => `id-${index}`) },
      'at most 100 ids',
    ],
    [
      'a result count of zero',
      { action: 'Query', vector: [0.1], topK: 0 },
      'Results must be a whole number from 1 to 1000',
    ],
  ] as const
  const cases = (Object.keys(stores) as Store[]).flatMap((store) =>
    refusals.map(([what, config, message]) => [store, what, config, message] as const),
  )

  it.each(cases)('%s refuses %s before calling anything', async (store, _what, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask(store, config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
