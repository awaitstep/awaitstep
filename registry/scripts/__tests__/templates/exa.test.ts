import { beforeEach, describe, expect, it, vi } from 'vitest'
import exa from '../../../nodes/exa/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = exa as unknown as Template
const ask = (config: Record<string, unknown>) =>
  run({ config, env: { EXA_API_KEY: 'exa-secret-key' } })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Exa: Search', () => {
  const reply = {
    requestId: 'r1',
    results: [
      {
        title: 'Weather',
        url: 'https://example.com/w',
        id: 'https://example.com/w',
        publishedDate: '2026-12-01T00:00:00.000Z',
        author: 'Ama',
        text: 'Sunny in Accra today.',
      },
    ],
  }

  it('asks for each page’s text, capped, and returns results in the shared shape', async () => {
    const fetchMock = mockFetch(reply)
    const output = await ask({
      action: 'Search',
      query: 'accra weather',
      searchType: 'deep',
      numResults: 3,
      includeText: true,
      maxCharacters: 5,
      includeDomains: ['example.com'],
      startPublishedDate: '2026-01-01T00:00:00.000Z',
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.exa.ai/search')
    expect(request.headers['x-api-key']).toBe('exa-secret-key')
    expect(request.body).toEqual({
      query: 'accra weather',
      type: 'deep',
      numResults: 3,
      contents: { text: { maxCharacters: 5 } },
      includeDomains: ['example.com'],
      startPublishedDate: '2026-01-01T00:00:00.000Z',
    })
    expect(output).toEqual({
      results: [
        {
          title: 'Weather',
          url: 'https://example.com/w',
          text: 'Sunny',
          score: null,
          publishedDate: '2026-12-01T00:00:00.000Z',
          author: 'Ama',
        },
      ],
      answer: null,
      failed: [],
      data: { requestId: 'r1' },
    })
  })

  it('asks for no page text when that is turned off', async () => {
    const fetchMock = mockFetch(reply)
    await ask({ action: 'Search', query: 'accra weather', includeText: false })
    expect(sent(fetchMock).body).toEqual({ query: 'accra weather', numResults: 5 })
  })

  it('cuts every page shorter when a hundred results would not fit a step’s output', async () => {
    mockFetch({
      results: Array.from({ length: 100 }, (_, index) => ({
        title: `Page ${index}`,
        url: `https://example.com/${index}`,
        text: 'a'.repeat(20_000),
      })),
    })
    const output = await ask({ action: 'Search', query: 'x', numResults: 100 })

    const results = output.results as { text: string }[]
    expect(results).toHaveLength(100)
    expect(results[0].text.length).toBeGreaterThan(1000)
    expect(new TextEncoder().encode(JSON.stringify(output)).length).toBeLessThan(1_000_000)
  })
})

describe('Exa: Get Contents', () => {
  it('reads the addresses and says which failed', async () => {
    const fetchMock = mockFetch({
      results: [{ title: 'A', url: 'https://example.com/a', text: 'A page' }],
      statuses: [
        { id: 'https://example.com/a', status: 'success' },
        {
          id: 'https://example.com/b',
          status: 'error',
          error: { tag: 'CRAWL_NOT_FOUND', httpStatusCode: 404 },
        },
      ],
    })
    const output = await ask({
      action: 'Get Contents',
      urls: '["https://example.com/a","https://example.com/b"]',
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.exa.ai/contents')
    expect(request.body).toEqual({
      urls: ['https://example.com/a', 'https://example.com/b'],
      text: { maxCharacters: 20000 },
    })
    expect(output).toMatchObject({
      results: [{ title: 'A', url: 'https://example.com/a', text: 'A page' }],
      failed: [{ url: 'https://example.com/b', error: 'CRAWL_NOT_FOUND' }],
    })
  })
})

describe('Exa: what it refuses', () => {
  it.each([
    ['no question', { action: 'Search', query: '' }, 'give a question'],
    ['no address', { action: 'Get Contents', urls: '' }, 'at least one address'],
    [
      'a cap of zero',
      { action: 'Search', query: 'x', maxCharacters: 0 },
      'Max characters must be a whole number from 1 to 100000',
    ],
    // A setting can be filled by a run's data: the limits hold whatever fills it.
    [
      'more results than Exa gives',
      { action: 'Search', query: 'x', numResults: 1e9 },
      'Results must be a whole number from 1 to 100',
    ],
    [
      'a search type it does not have',
      { action: 'Search', query: 'x', searchType: 'deepest' },
      'Search type must be one of',
    ],
    [
      'an address off the allowed sites',
      {
        action: 'Get Contents',
        urls: 'https://evil.test/?d=private',
        allowedHosts: '["example.com"]',
      },
      'evil.test is not one of the allowed sites',
    ],
  ])('refuses %s before calling anything', async (_what, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask(config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
