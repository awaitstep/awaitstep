export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Firecrawl'
  const key = String(ctx.env.FIRECRAWL_API_KEY ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: FIRECRAWL_API_KEY is empty, or has a space or a line break in it`)
  }

  const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  const asText = (value: unknown): string =>
    value === null || value === undefined
      ? ''
      : typeof value === 'string'
        ? value
        : JSON.stringify(value)
  const isOn = (value: unknown): boolean => value === true || value === 'true'
  const isOff = (value: unknown): boolean => value === false || value === 'false'
  const bytesOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length

  /** A JSON setting: text is parsed, a value from an expression is taken as it is; empty is unset. */
  function setting(value: unknown, label: string): unknown {
    if (value === null || value === undefined) return undefined
    if (typeof value !== 'string') return value
    if (value.trim() === '') return undefined
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${SERVICE}: ${label} is not valid JSON`)
    }
  }

  /** A number setting: empty is unset, anything that is not a number is refused. */
  function numberSetting(value: unknown, label: string): number | undefined {
    if (value === null || value === undefined || value === '') return undefined
    const number = Number(value)
    if (!Number.isFinite(number)) throw new Error(`${SERVICE}: ${label} must be a number`)
    return number
  }

  /** A whole number within bounds. A setting can be filled by a run's data, so the bounds are held here. */
  function whole(
    value: unknown,
    label: string,
    least: number,
    most: number,
    unset: number,
  ): number {
    const number = numberSetting(value, label) ?? unset
    if (!Number.isInteger(number) || number < least || number > most) {
      throw new Error(`${SERVICE}: ${label} must be a whole number from ${least} to ${most}`)
    }
    return number
  }

  /** One of a setting's own choices; empty is unset. */
  function choice(value: unknown, label: string, choices: string[]): string {
    const text = asText(value).trim()
    if (text !== '' && !choices.includes(text)) {
      throw new Error(`${SERVICE}: ${label} must be one of ${choices.join(', ')}`)
    }
    return text
  }

  /** A list: JSON, a value from an expression, or one entry typed on its own. */
  function listOf(value: unknown, label: string): unknown[] {
    let list: unknown = value
    if (typeof value === 'string') {
      const text = value.trim()
      if (text === '') return []
      // One entry is kept as it was typed; only a list, an object or quoted text is read as JSON.
      // (\x7b is an opening brace: the code generator counts the braces in a template's text.)
      list = text
      if (/^[["\x7b]/.test(text)) {
        try {
          list = JSON.parse(text)
        } catch {
          throw new Error(`${SERVICE}: ${label} is not valid JSON`)
        }
      }
    }
    if (list === null || list === undefined) return []
    if (isRecord(list)) throw new Error(`${SERVICE}: ${label} must be a list`)
    return Array.isArray(list) ? list : [list]
  }

  /** Why the service refused, in its own words, whichever way it writes errors. */
  function reason(data: unknown): string {
    if (!isRecord(data)) return ''
    const detail = Array.isArray(data.detail) ? data.detail[0] : data.detail
    const found = [
      isRecord(data.error) ? data.error.message : data.error,
      data.message,
      isRecord(detail) ? (detail.error ?? detail.msg) : detail,
      isRecord(data.status) ? data.status.error : undefined,
    ].find((value) => typeof value === 'string' && value !== '')
    return typeof found === 'string' ? found : ''
  }

  /** The key taken out of text, as it is and as it reads inside an address. */
  const redacted = (text: string): string =>
    key.length < 8
      ? text
      : text.split(key).join('[redacted]').split(encodeURIComponent(key)).join('[redacted]')

  /** The key taken out of every text in an answer. Done after parsing, so no way of escaping it in JSON hides it. */
  function clean(value: unknown): unknown {
    if (typeof value === 'string') return redacted(value)
    if (Array.isArray(value)) return value.map(clean)
    if (!isRecord(value)) return value
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, clean(entry)]))
  }

  /** The answer's text, read up to a size a Worker can hold. */
  async function read(response: Response): Promise<string> {
    const MOST_BYTES = 12 * 1024 * 1024
    const reader = response.body?.getReader()
    if (!reader) return ''
    const decoder = new TextDecoder()
    let text = ''
    let bytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MOST_BYTES) {
        await reader.cancel()
        throw new Error(`${SERVICE} answered with more than 12 MB, which is not read`)
      }
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  }

  async function call(
    method: string,
    url: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<unknown> {
    let response: Response
    try {
      response = await fetch(url, {
        method,
        // A redirect would carry the request, and what is in it, somewhere else.
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch (error) {
      // The reason is left out: it can repeat what was sent.
      throw new Error(
        `${SERVICE} could not be reached (${error instanceof Error ? error.name : 'error'})`,
      )
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new Error(`${SERVICE} answered with a redirect, which is not followed`)
    }
    // What a step returns or throws is stored: the key is taken out, should the service repeat it.
    const text = await read(response)
    let data: unknown
    try {
      data = clean(JSON.parse(text))
    } catch {
      data = undefined
    }
    if (!response.ok) {
      throw new Error(
        `${SERVICE} API error (${response.status}): ${(reason(data) || redacted(text)).slice(0, 300) || response.statusText}`,
      )
    }
    return data
  }

  /** The service's answer without the parts already returned under their own names. */
  function rest(raw: unknown, ...returned: string[]): Json {
    if (!isRecord(raw)) return raw === undefined || raw === null ? {} : { result: raw }
    return Object.fromEntries(Object.entries(raw).filter(([name]) => !returned.includes(name)))
  }

  /** A step's output may be about 1 MiB: an answer past that is refused here, with the reason. */
  function withinLimit<Output>(output: Output, instead: string): Output {
    if (bytesOf(output) > 900_000) {
      throw new Error(`${SERVICE}: the answer is too large for one step. ${instead}`)
    }
    return output
  }

  // A step's output may be about 1 MiB: what is returned stays well under it.
  const OUTPUT_BYTES = 700_000
  const FEWER = 'Ask for fewer results or pages.'
  const maxCharacters = whole(ctx.config.maxCharacters, 'Max characters', 1, 100_000, 20_000)
  const texts = (value: unknown, label: string): string[] =>
    listOf(value, label)
      .map((entry) => asText(entry).trim())
      .filter((entry) => entry !== '')
  /** A title or an address, which a page's author writes: kept to a sane length. */
  const short = (value: unknown, most: number): string => asText(value).slice(0, most)

  // Sites an address may be on, when the setting is filled. A model or a run's data can choose an
  // address, and an address can carry data out in its own text.
  const allowedSites = texts(ctx.config.allowedHosts, 'Allowed sites').map((site) =>
    site.toLowerCase().replace(/^(\*\.|\.)+/, ''),
  )

  /** A web address to hand to the service, written one way, and on an allowed site. */
  function webAddress(value: unknown): string {
    const text = asText(value).trim()
    let url: URL
    try {
      url = new URL(text)
    } catch {
      throw new Error(`${SERVICE}: the address must start with https:// or http://`)
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error(`${SERVICE}: the address must start with https:// or http://`)
    }
    if (url.username || url.password) {
      throw new Error(`${SERVICE}: the address must not have a sign-in part`)
    }
    const host = url.hostname
    if (
      allowedSites.length > 0 &&
      !allowedSites.some((site) => host === site || host.endsWith(`.${site}`))
    ) {
      throw new Error(`${SERVICE}: ${host.slice(0, 100)} is not one of the allowed sites`)
    }
    return url.href
  }

  /** Text cut to `limit` characters, never through the middle of one. */
  function clip(text: string, limit: number): string {
    if (text.length <= limit) return text
    const last = text.charCodeAt(limit - 1)
    return text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit)
  }

  /** Pages with their text cut to Max characters, and shorter still when the list would not fit a step's output. */
  function fitted<Page extends { text: string }>(pages: Page[]): Page[] {
    let limit = Math.min(maxCharacters, Math.max(1, ...pages.map((page) => page.text.length)))
    let cut = pages.map((page) => ({ ...page, text: clip(page.text, limit) }))
    while (limit > 1 && bytesOf(cut) > OUTPUT_BYTES) {
      limit = Math.floor(limit / 2)
      cut = pages.map((page) => ({ ...page, text: clip(page.text, limit) }))
    }
    return cut
  }

  const base = 'https://api.firecrawl.dev/v2'
  const headers = { Authorization: `Bearer ${key}` }
  // Every action returns every output, so a later node never reads a name that is not there.
  const blank = {
    text: '',
    title: '',
    url: '',
    links: [] as string[],
    metadata: {} as Json,
    crawlId: '',
    status: '',
    total: null as number | null,
    completed: null as number | null,
    pages: [] as { url: string; title: string; text: string }[],
    nextSkip: null as number | null,
    data: {} as Json,
  }

  /** A page's links, as many and as long as fit a step's output. */
  const linksOf = (list: unknown[]): string[] =>
    list
      .map((link) => (isRecord(link) ? asText(link.url) : asText(link)))
      .filter((link) => link !== '' && link.length <= 2000)
      .slice(0, 1000)

  /** What a page says about itself: its plain values, kept short. A page's author writes these. */
  function about(metadata: Json): Json {
    const kept: [string, unknown][] = []
    for (const [name, value] of Object.entries(metadata)) {
      if (kept.length === 60) break
      if (typeof value === 'string') kept.push([name.slice(0, 100), value.slice(0, 1000)])
      else if (typeof value === 'number' || typeof value === 'boolean') {
        kept.push([name.slice(0, 100), value])
      }
    }
    return Object.fromEntries(kept)
  }

  switch (action) {
    case 'Scrape': {
      const withLinks = isOn(ctx.config.includeLinks)
      const body: Json = {
        url: webAddress(ctx.config.url),
        formats: withLinks ? ['markdown', 'links'] : ['markdown'],
        onlyMainContent: !isOff(ctx.config.onlyMainContent),
      }
      const waitFor = whole(ctx.config.waitFor, 'Wait', 0, 30_000, 0)
      if (waitFor > 0) body.waitFor = waitFor

      const raw = await call('POST', `${base}/scrape`, headers, body)
      const data = isRecord(raw) && isRecord(raw.data) ? raw.data : undefined
      if (!data) throw new Error('Firecrawl returned no page')
      const metadata = isRecord(data.metadata) ? data.metadata : {}
      return withinLimit(
        {
          ...blank,
          text: fitted([{ text: asText(data.markdown) }])[0].text,
          title: short(metadata.title, 500),
          url: short(metadata.url || metadata.sourceURL, 2000),
          links: linksOf(Array.isArray(data.links) ? data.links : []),
          metadata: about(metadata),
          data: rest(raw, 'data'),
        },
        FEWER,
      )
    }

    case 'Start Crawl': {
      const body: Json = {
        url: webAddress(ctx.config.url),
        limit: whole(ctx.config.limit, 'Pages', 1, 1000, 10),
        scrapeOptions: {
          formats: ['markdown'],
          onlyMainContent: !isOff(ctx.config.onlyMainContent),
        },
      }
      if (numberSetting(ctx.config.maxDiscoveryDepth, 'Depth') !== undefined) {
        body.maxDiscoveryDepth = whole(ctx.config.maxDiscoveryDepth, 'Depth', 0, 10, 0)
      }
      const only = texts(ctx.config.includePaths, 'Only these paths')
      if (only.length > 0) body.includePaths = only
      const not = texts(ctx.config.excludePaths, 'Not these paths')
      if (not.length > 0) body.excludePaths = not

      const raw = await call('POST', `${base}/crawl`, headers, body)
      const crawlId = isRecord(raw) ? asText(raw.id) : ''
      if (!crawlId) throw new Error('Firecrawl did not start the crawl')
      return withinLimit({ ...blank, crawlId, status: 'scraping', data: rest(raw) }, FEWER)
    }

    case 'Get Crawl': {
      const crawlId = asText(ctx.config.crawlId).trim()
      if (!/^[0-9a-f-]{8,64}$/i.test(crawlId)) {
        throw new Error('Firecrawl: the crawl id is the crawlId a Start Crawl returned')
      }
      const skip = whole(ctx.config.skip, 'Skip', 0, 1_000_000, 0)
      const raw = await call(
        'GET',
        `${base}/crawl/${encodeURIComponent(crawlId)}${skip > 0 ? `?skip=${skip}` : ''}`,
        headers,
      )
      if (!isRecord(raw)) throw new Error('Firecrawl did not answer with JSON')
      const read = (Array.isArray(raw.data) ? raw.data.filter(isRecord) : []).map((entry) => {
        const metadata = isRecord(entry.metadata) ? entry.metadata : {}
        return {
          url: short(metadata.url || metadata.sourceURL, 2000),
          title: short(metadata.title, 500),
          text: clip(asText(entry.markdown), maxCharacters),
        }
      })
      // As many pages as fit a step's output; the rest are asked for with Skip.
      const pages: typeof read = []
      let bytes = 0
      for (const entry of read) {
        const size = bytesOf(entry)
        if (pages.length > 0 && bytes + size > OUTPUT_BYTES) break
        pages.push(entry)
        bytes += size
      }
      // Firecrawl's own `next` says where its answer stopped: `…/crawl/<id>?skip=<n>`.
      const theirs = /[?&]skip=(\d+)/.exec(asText(raw.next))
      const nextSkip =
        pages.length < read.length ? skip + pages.length : theirs ? Number(theirs[1]) : null
      return withinLimit(
        {
          ...blank,
          crawlId,
          status: short(raw.status, 100),
          total: typeof raw.total === 'number' ? raw.total : null,
          completed: typeof raw.completed === 'number' ? raw.completed : null,
          pages: fitted(pages),
          nextSkip,
          data: rest(raw, 'data', 'next'),
        },
        FEWER,
      )
    }

    case 'Map': {
      const body: Json = {
        url: webAddress(ctx.config.url),
        limit: whole(ctx.config.limit, 'Pages', 1, 5000, 10),
      }
      const search = asText(ctx.config.search).trim()
      if (search) body.search = search

      const raw = await call('POST', `${base}/map`, headers, body)
      const links = isRecord(raw) && Array.isArray(raw.links) ? raw.links : []
      return withinLimit({ ...blank, links: linksOf(links), data: rest(raw, 'links') }, FEWER)
    }

    default:
      throw new Error(`Firecrawl: unknown action "${action}"`)
  }
}
