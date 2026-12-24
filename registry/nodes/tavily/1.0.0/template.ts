export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Tavily'
  const key = String(ctx.env.TAVILY_API_KEY ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: TAVILY_API_KEY is empty, or has a space or a line break in it`)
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

  const headers = { Authorization: `Bearer ${key}` }

  switch (action) {
    case 'Search': {
      const query = asText(ctx.config.query).trim()
      if (!query) throw new Error('Tavily: give a question to search for')
      const fullPages = isOn(ctx.config.includeRawContent)
      const body: Json = { query, max_results: whole(ctx.config.maxResults, 'Results', 1, 20, 5) }
      const depth = choice(ctx.config.searchDepth, 'Depth', [
        'basic',
        'advanced',
        'fast',
        'ultra-fast',
      ])
      if (depth) body.search_depth = depth
      const topic = choice(ctx.config.topic, 'Topic', ['general', 'news', 'finance'])
      if (topic) body.topic = topic
      const timeRange = choice(ctx.config.timeRange, 'Time range', [
        'any',
        'day',
        'week',
        'month',
        'year',
      ])
      if (timeRange && timeRange !== 'any') body.time_range = timeRange
      if (isOn(ctx.config.includeAnswer)) body.include_answer = true
      if (fullPages) body.include_raw_content = 'markdown'
      const only = texts(ctx.config.includeDomains, 'Only these sites')
      if (only.length > 0) body.include_domains = only
      const not = texts(ctx.config.excludeDomains, 'Not these sites')
      if (not.length > 0) body.exclude_domains = not

      const raw = await call('POST', 'https://api.tavily.com/search', headers, body)
      if (!isRecord(raw)) throw new Error('Tavily did not answer with JSON')
      const found = Array.isArray(raw.results) ? raw.results.filter(isRecord) : []
      return withinLimit(
        {
          results: fitted(
            found.map((result) => ({
              title: short(result.title, 500),
              url: short(result.url, 2000),
              text: asText((fullPages && result.raw_content) || result.content),
              score: typeof result.score === 'number' ? result.score : null,
              publishedDate:
                typeof result.published_date === 'string' ? result.published_date : null,
            })),
          ),
          answer: typeof raw.answer === 'string' ? raw.answer : null,
          failed: [],
          data: rest(raw, 'results', 'answer', 'images'),
        },
        FEWER,
      )
    }

    case 'Extract': {
      const given = texts(ctx.config.urls, 'Addresses')
      if (given.length === 0) throw new Error('Tavily: give at least one address to read')
      if (given.length > 20) throw new Error('Tavily: at most 20 addresses in one step')
      const body: Json = { urls: given.map(webAddress), format: 'markdown' }
      const depth = choice(ctx.config.extractDepth, 'Depth', ['basic', 'advanced'])
      if (depth) body.extract_depth = depth

      const raw = await call('POST', 'https://api.tavily.com/extract', headers, body)
      if (!isRecord(raw)) throw new Error('Tavily did not answer with JSON')
      const read = Array.isArray(raw.results) ? raw.results.filter(isRecord) : []
      const failed = Array.isArray(raw.failed_results) ? raw.failed_results.filter(isRecord) : []
      return withinLimit(
        {
          results: fitted(
            read.map((result) => ({
              title: '',
              url: short(result.url, 2000),
              text: asText(result.raw_content),
              score: null,
              publishedDate:
                typeof result.published_date === 'string' ? result.published_date : null,
            })),
          ),
          answer: null,
          failed: failed.map((entry) => ({
            url: short(entry.url, 2000),
            error: short(entry.error, 300),
          })),
          data: rest(raw, 'results', 'failed_results'),
        },
        FEWER,
      )
    }

    default:
      throw new Error(`Tavily: unknown action "${action}"`)
  }
}
