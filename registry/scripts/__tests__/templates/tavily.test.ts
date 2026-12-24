import { beforeEach, describe, expect, it, vi } from 'vitest'
import tavily from '../../../nodes/tavily/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = tavily as unknown as Template
const ask = (config: Record<string, unknown>) =>
  run({ config, env: { TAVILY_API_KEY: 'tvly-secret-key' } })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Tavily: Search', () => {
  const reply = {
    query: 'accra weather',
    answer: 'Sunny.',
    results: [
      {
        title: 'Weather',
        url: 'https://example.com/w',
        content: 'Sunny in Accra.',
        raw_content: 'Full page about the weather in Accra.',
        score: 0.9,
      },
    ],
    request_id: 'r1',
  }

  it('sends the question and its options, and returns the matching part of each page', async () => {
    const fetchMock = mockFetch(reply)
    const output = await ask({
      action: 'Search',
      query: ' accra weather ',
      maxResults: 3,
      searchDepth: 'advanced',
      topic: 'news',
      timeRange: 'week',
      includeAnswer: true,
      includeDomains: '["example.com"]',
      excludeDomains: ['spam.example'],
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.tavily.com/search')
    expect(request.method).toBe('POST')
    expect(request.headers.Authorization).toBe('Bearer tvly-secret-key')
    expect(request.body).toEqual({
      query: 'accra weather',
      max_results: 3,
      search_depth: 'advanced',
      topic: 'news',
      time_range: 'week',
      include_answer: true,
      include_domains: ['example.com'],
      exclude_domains: ['spam.example'],
    })
    expect(output).toEqual({
      results: [
        {
          title: 'Weather',
          url: 'https://example.com/w',
          text: 'Sunny in Accra.',
          score: 0.9,
          publishedDate: null,
        },
      ],
      answer: 'Sunny.',
      failed: [],
      data: { query: 'accra weather', request_id: 'r1' },
    })
  })

  it('asks for five results unless told otherwise, and cuts full pages to the most characters allowed', async () => {
    const fetchMock = mockFetch(reply)
    const output = await ask({
      action: 'Search',
      query: 'accra weather',
      timeRange: 'any',
      includeRawContent: true,
      maxCharacters: 9,
    })

    expect(sent(fetchMock).body).toEqual({
      query: 'accra weather',
      max_results: 5,
      include_raw_content: 'markdown',
    })
    expect((output.results as { text: string }[])[0].text).toBe('Full page')
  })

  it('never cuts a character in half', async () => {
    mockFetch({ results: [{ title: 'T', url: 'https://example.com', content: 'ab😀cd' }] })
    const output = await ask({ action: 'Search', query: 'x', maxCharacters: 3 })
    expect((output.results as { text: string }[])[0].text).toBe('ab')
  })

  it('cuts every page shorter when the results would not fit a step’s output', async () => {
    const page = 'é'.repeat(100_000)
    mockFetch({
      results: Array.from({ length: 20 }, (_, index) => ({
        title: `Page ${index}`,
        url: `https://example.com/${index}`,
        raw_content: page,
      })),
    })
    const output = await ask({
      action: 'Search',
      query: 'x',
      includeRawContent: true,
      maxCharacters: 100_000,
    })

    const results = output.results as { text: string }[]
    expect(results).toHaveLength(20)
    expect(new Set(results.map((result) => result.text.length)).size).toBe(1)
    expect(results[0].text.length).toBeGreaterThan(1000)
    expect(new TextEncoder().encode(JSON.stringify(output)).length).toBeLessThan(1_000_000)
  })
})

describe('Tavily: Extract', () => {
  it.each([
    ['one address as text', 'https://example.com/a', ['https://example.com/a']],
    ['one address in quotes', '"https://example.com/a"', ['https://example.com/a']],
    [
      'a list',
      ['https://example.com/a', 'https://example.com/b'],
      ['https://example.com/a', 'https://example.com/b'],
    ],
  ])('reads %s and says which addresses failed', async (_what, urls, sentUrls) => {
    const fetchMock = mockFetch({
      results: [{ url: 'https://example.com/a', raw_content: '# A page' }],
      failed_results: [{ url: 'https://example.com/b', error: 'Not found' }],
    })
    const output = await ask({ action: 'Extract', urls, extractDepth: 'advanced' })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.tavily.com/extract')
    expect(request.body).toEqual({ urls: sentUrls, format: 'markdown', extract_depth: 'advanced' })
    expect(output).toMatchObject({
      results: [{ url: 'https://example.com/a', text: '# A page' }],
      failed: [{ url: 'https://example.com/b', error: 'Not found' }],
    })
  })
})

describe('Tavily: what a page’s author or a model can reach', () => {
  it('keeps a title and an address to a sane length, whatever the page says', async () => {
    mockFetch({
      results: [{ title: 't'.repeat(900_000), url: `https://example.com/${'u'.repeat(900_000)}` }],
    })
    const output = await ask({ action: 'Search', query: 'x' })
    const [result] = output.results as { title: string; url: string }[]
    expect(result.title).toHaveLength(500)
    expect(result.url).toHaveLength(2000)
  })

  it.each([
    ['a site on the list', 'https://example.com/a', 'https://example.com/a'],
    ['a subdomain of one', 'https://docs.example.com/a', 'https://docs.example.com/a'],
    // Written one way, so Tavily reads the same site that was checked.
    [
      'an address with a backslash',
      'https://example.com\\@evil.test/a',
      'https://example.com/@evil.test/a',
    ],
  ])('reads %s when Allowed sites is set', async (_what, address, sentAddress) => {
    const fetchMock = mockFetch({ results: [] })
    await ask({ action: 'Extract', urls: address, allowedHosts: '["Example.com"]' })
    expect((sent(fetchMock).body as { urls: string[] }).urls).toEqual([sentAddress])
  })

  it.each([
    ['another site', 'https://evil.test/?d=private', 'evil.test is not one of the allowed sites'],
    ['a look-alike site', 'https://example.com.evil.test/', 'is not one of the allowed sites'],
    ['a site ending the same', 'https://notexample.com/', 'is not one of the allowed sites'],
    [
      'one bad address in a list',
      ['https://example.com/a', 'https://evil.test/'],
      'is not one of the allowed sites',
    ],
  ])(
    'refuses %s when Allowed sites is set, before calling anything',
    async (_what, urls, message) => {
      const fetchMock = mockFetch({ results: [] })
      await expect(ask({ action: 'Extract', urls, allowedHosts: ['example.com'] })).rejects.toThrow(
        message,
      )
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )
})

describe('Tavily: what it refuses', () => {
  it.each([
    ['no question', { action: 'Search', query: '  ' }, 'give a question'],
    ['no address', { action: 'Extract', urls: '[]' }, 'at least one address'],
    [
      'more than 20 addresses',
      { action: 'Extract', urls: Array.from({ length: 21 }, (_, i) => `https://example.com/${i}`) },
      'at most 20 addresses',
    ],
    [
      'sites that are not JSON',
      { action: 'Search', query: 'x', includeDomains: '[a' },
      'not valid JSON',
    ],
    [
      'sites that are not a list',
      { action: 'Search', query: 'x', includeDomains: '{"a":1}' },
      'must be a list',
    ],
    [
      'a count that is not a number',
      { action: 'Search', query: 'x', maxResults: 'many' },
      'must be a number',
    ],
    // A setting can be filled by a run's data: the limits hold whatever fills it.
    [
      'more results than Tavily gives',
      { action: 'Search', query: 'x', maxResults: 1e9 },
      'Results must be a whole number from 1 to 20',
    ],
    [
      'a depth it does not have',
      { action: 'Search', query: 'x', searchDepth: 'deepest' },
      'Depth must be one of',
    ],
    [
      'more characters than a step holds',
      { action: 'Search', query: 'x', maxCharacters: 2 ** 53 },
      'Max characters must be a whole number from 1 to 100000',
    ],
    [
      'an address that is not a web address',
      { action: 'Extract', urls: 'file:///etc/passwd' },
      'must start with https://',
    ],
    [
      'an address with a sign-in part',
      { action: 'Extract', urls: 'https://user:pass@example.com' },
      'must not have a sign-in part',
    ],
    ['an action it does not have', { action: 'Crawl' }, 'unknown action "Crawl"'],
  ])('refuses %s before calling anything', async (_what, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask(config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
