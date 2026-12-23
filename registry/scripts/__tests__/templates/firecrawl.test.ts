import { beforeEach, describe, expect, it, vi } from 'vitest'
import firecrawl from '../../../nodes/firecrawl/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = firecrawl as unknown as Template
const ask = (config: Record<string, unknown>) =>
  run({ config, env: { FIRECRAWL_API_KEY: 'fc-secret-key' } })
const CRAWL_ID = '0b1a2c3d-4e5f-6071-8293-a4b5c6d7e8f9'
const OUTPUTS = [
  'completed',
  'crawlId',
  'data',
  'links',
  'metadata',
  'nextSkip',
  'pages',
  'status',
  'text',
  'title',
  'total',
  'url',
]

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Firecrawl', () => {
  it('reads one page as Markdown, cut to the most characters allowed', async () => {
    const fetchMock = mockFetch({
      success: true,
      data: {
        markdown: '# Accra\nThe capital of Ghana.',
        links: ['https://example.com/more'],
        metadata: { title: 'Accra', sourceURL: 'https://example.com/accra', statusCode: 200 },
      },
    })
    const output = await ask({
      action: 'Scrape',
      url: 'https://example.com/accra',
      includeLinks: true,
      onlyMainContent: false,
      waitFor: 500,
      maxCharacters: 7,
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.firecrawl.dev/v2/scrape')
    expect(request.headers.Authorization).toBe('Bearer fc-secret-key')
    expect(request.body).toEqual({
      url: 'https://example.com/accra',
      formats: ['markdown', 'links'],
      onlyMainContent: false,
      waitFor: 500,
    })
    expect(output).toMatchObject({
      text: '# Accra',
      title: 'Accra',
      url: 'https://example.com/accra',
      links: ['https://example.com/more'],
      metadata: { title: 'Accra', sourceURL: 'https://example.com/accra', statusCode: 200 },
      data: { success: true },
    })
  })

  it('starts a crawl of ten pages unless told otherwise, and returns its id', async () => {
    const fetchMock = mockFetch({ success: true, id: CRAWL_ID })
    const output = await ask({
      action: 'Start Crawl',
      url: 'https://example.com',
      includePaths: '["^/blog/.*"]',
      maxDiscoveryDepth: 2,
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.firecrawl.dev/v2/crawl')
    expect(request.body).toEqual({
      url: 'https://example.com/',
      limit: 10,
      scrapeOptions: { formats: ['markdown'], onlyMainContent: true },
      maxDiscoveryDepth: 2,
      includePaths: ['^/blog/.*'],
    })
    expect(output).toMatchObject({ crawlId: CRAWL_ID, status: 'scraping' })
  })

  it('gets a crawl’s pages so far, and where Firecrawl’s answer stopped', async () => {
    const fetchMock = mockFetch({
      status: 'scraping',
      total: 30,
      completed: 2,
      next: `https://api.firecrawl.dev/v2/crawl/${CRAWL_ID}?skip=2`,
      data: [
        { markdown: 'Page one', metadata: { title: 'One', url: 'https://example.com/1' } },
        { markdown: 'Page two', metadata: { title: 'Two', sourceURL: 'https://example.com/2' } },
      ],
    })
    const output = await ask({ action: 'Get Crawl', crawlId: CRAWL_ID })

    const request = sent(fetchMock)
    expect(request.method).toBe('GET')
    expect(request.url).toBe(`https://api.firecrawl.dev/v2/crawl/${CRAWL_ID}`)
    expect(request.body).toBeUndefined()
    expect(output).toMatchObject({
      crawlId: CRAWL_ID,
      status: 'scraping',
      total: 30,
      completed: 2,
      pages: [
        { url: 'https://example.com/1', title: 'One', text: 'Page one' },
        { url: 'https://example.com/2', title: 'Two', text: 'Page two' },
      ],
      nextSkip: 2,
      data: { status: 'scraping', total: 30, completed: 2 },
    })
  })

  it('returns only the pages that fit a step’s output, and where to carry on', async () => {
    const fetchMock = mockFetch({
      status: 'completed',
      total: 100,
      completed: 100,
      data: Array.from({ length: 100 }, (_, index) => ({
        markdown: 'a'.repeat(20_000),
        metadata: { title: `Page ${index}`, url: `https://example.com/${index}` },
      })),
    })
    const output = await ask({ action: 'Get Crawl', crawlId: CRAWL_ID, skip: 40 })

    expect(sent(fetchMock).url).toBe(`https://api.firecrawl.dev/v2/crawl/${CRAWL_ID}?skip=40`)
    const pages = output.pages as { text: string }[]
    expect(pages.length).toBeGreaterThan(10)
    expect(pages.length).toBeLessThan(100)
    expect(pages[0].text).toHaveLength(20_000)
    expect(output.nextSkip).toBe(40 + pages.length)
    expect(new TextEncoder().encode(JSON.stringify(output)).length).toBeLessThan(1_000_000)
  })

  it('lists a site’s addresses', async () => {
    const fetchMock = mockFetch({
      success: true,
      links: [{ url: 'https://example.com/a', title: 'A' }, { url: 'https://example.com/b' }],
    })
    const output = await ask({
      action: 'Map',
      url: 'https://example.com',
      search: 'docs',
      limit: 50,
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.firecrawl.dev/v2/map')
    expect(request.body).toEqual({ url: 'https://example.com/', limit: 50, search: 'docs' })
    expect(output).toMatchObject({
      links: ['https://example.com/a', 'https://example.com/b'],
      nextSkip: null,
    })
  })

  it('keeps links and what a page says about itself within a step’s output', async () => {
    mockFetch({
      data: {
        markdown: 'Page',
        links: Array.from({ length: 60_000 }, (_, index) => `https://example.com/${index}`),
        metadata: {
          title: 't'.repeat(100_000),
          description: 'd'.repeat(3_000_000),
          statusCode: 200,
          ogImage: { url: 'x'.repeat(100_000) },
        },
      },
    })
    const output = await ask({ action: 'Scrape', url: 'https://example.com', includeLinks: true })

    expect(output.links).toHaveLength(1000)
    expect(output.title).toHaveLength(500)
    expect(output.metadata).toEqual({
      title: 't'.repeat(1000),
      description: 'd'.repeat(1000),
      statusCode: 200,
    })
    expect(new TextEncoder().encode(JSON.stringify(output)).length).toBeLessThan(200_000)
  })

  it('lists at most a thousand of a site’s addresses, however many come back', async () => {
    mockFetch({
      links: Array.from({ length: 100_000 }, (_, index) => ({
        url: `https://example.com/${index}`,
      })),
    })
    const output = await ask({ action: 'Map', url: 'https://example.com', limit: 5000 })
    expect(output.links).toHaveLength(1000)
  })

  it.each([
    ['Scrape', { url: 'https://example.com' }, { data: { markdown: 'x', metadata: {} } }],
    ['Start Crawl', { url: 'https://example.com' }, { id: CRAWL_ID }],
    ['Get Crawl', { crawlId: CRAWL_ID }, { status: 'completed', data: [] }],
    ['Map', { url: 'https://example.com' }, { links: [] }],
  ])(
    '%s returns every output, so a later node never reads a name that is not there',
    async (action, config, reply) => {
      mockFetch(reply)
      expect(Object.keys(await ask({ action, ...config })).sort()).toEqual(OUTPUTS)
    },
  )

  it.each([
    [
      'an address that is not a web address',
      { action: 'Scrape', url: 'file:///etc/passwd' },
      'must start with https://',
    ],
    [
      'a crawl id that is a path',
      { action: 'Get Crawl', crawlId: '../../team' },
      'the crawlId a Start Crawl returned',
    ],
    [
      'a crawl id with a query',
      { action: 'Get Crawl', crawlId: `${CRAWL_ID}?x=1` },
      'the crawlId a Start Crawl returned',
    ],
    [
      'a skip that is not a count',
      { action: 'Get Crawl', crawlId: CRAWL_ID, skip: -1 },
      'Skip must be a whole number',
    ],
    // A setting can be filled by a run's data or a model: the limits hold whatever fills it.
    [
      'a crawl of more pages than a thousand',
      { action: 'Start Crawl', url: 'https://example.com', limit: 1e9 },
      'Pages must be a whole number from 1 to 1000',
    ],
    [
      'a crawl deeper than ten links',
      { action: 'Start Crawl', url: 'https://example.com', maxDiscoveryDepth: 1e9 },
      'Depth must be a whole number from 0 to 10',
    ],
    [
      'a list of more than five thousand addresses',
      { action: 'Map', url: 'https://example.com', limit: 5001 },
      'Pages must be a whole number from 1 to 5000',
    ],
    [
      'a wait longer than thirty seconds',
      { action: 'Scrape', url: 'https://example.com', waitFor: 60_000 },
      'Wait must be a whole number from 0 to 30000',
    ],
    [
      'a page off the allowed sites',
      { action: 'Scrape', url: 'https://evil.test/?d=private', allowedHosts: '["example.com"]' },
      'evil.test is not one of the allowed sites',
    ],
    [
      'a crawl off the allowed sites',
      { action: 'Start Crawl', url: 'https://evil.test/', allowedHosts: ['example.com'] },
      'is not one of the allowed sites',
    ],
  ])('refuses %s before calling anything', async (_what, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask(config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
