export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Upstash Vector'
  const key = String(ctx.env.UPSTASH_VECTOR_REST_TOKEN ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(
      `${SERVICE}: UPSTASH_VECTOR_REST_TOKEN is empty, or has a space or a line break in it`,
    )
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

  /** An id as this store takes it. */
  function storeId(id: string | number): string | number {
    return String(id)
  }

  /** The vectors to store: `[{ id, values, metadata }]`; `vector` and `payload` are read too. */
  function vectorsToStore(): { id: string | number; values: number[]; metadata?: Json }[] {
    const list = setting(ctx.config.vectors, 'Vectors')
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error(`${SERVICE}: Vectors must be a list of { id, values, metadata }`)
    }
    if (list.length > 1000) throw new Error(`${SERVICE}: at most 1000 vectors in one step`)
    return list.map((entry) => {
      if (!isRecord(entry)) throw new Error(`${SERVICE}: every vector must be an object`)
      const id = entry.id
      if ((typeof id !== 'string' || id === '') && typeof id !== 'number') {
        throw new Error(`${SERVICE}: every vector needs an id`)
      }
      const metadata = entry.metadata ?? entry.payload
      return {
        id: storeId(id),
        values: numbers(entry.values ?? entry.vector, `the values of "${String(id).slice(0, 80)}"`),
        ...(isRecord(metadata) ? { metadata } : {}),
      }
    })
  }

  /** An embedding: a list of numbers, as a value or as JSON text. */
  function numbers(value: unknown, label: string): number[] {
    const list = setting(value, label)
    if (
      !Array.isArray(list) ||
      list.length === 0 ||
      !list.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
    ) {
      throw new Error(`${SERVICE}: ${label} must be a list of numbers`)
    }
    return list as number[]
  }

  /** The ids to fetch or delete: a list, or one id on its own. */
  function idsOf(most: number): (string | number)[] {
    const ids = listOf(ctx.config.ids, 'Ids')
      .filter(
        (id): id is string | number =>
          (typeof id === 'string' && id.trim() !== '') || typeof id === 'number',
      )
      .map((id) => storeId(typeof id === 'string' ? id.trim() : id))
    if (ids.length === 0) throw new Error(`${SERVICE}: give at least one id`)
    if (ids.length > most) throw new Error(`${SERVICE}: at most ${most} ids in one step`)
    return ids
  }

  const FEWER = 'Ask for fewer vectors, or turn off Include values.'
  const topK = whole(ctx.config.topK, 'Results', 1, 1000, 5)
  /** A name that becomes a piece of an address: "." and ".." would move the request elsewhere. */
  function placeName(value: unknown, label: string): string {
    const name = asText(value).trim()
    if (name === '.' || name === '..') throw new Error(`${SERVICE}: ${label} cannot be . or ..`)
    return name
  }
  const withMetadata = !isOff(ctx.config.includeMetadata)
  const withValues = isOn(ctx.config.includeValues)
  const empty = { matches: [], vectors: [], count: 0 }
  /** A match or a stored vector as every store here returns it; ids are text. */
  const found = (id: unknown, values: unknown, metadata: unknown) => ({
    id: asText(id),
    metadata: isRecord(metadata) ? metadata : null,
    ...(withValues ? { values: Array.isArray(values) ? values : null } : {}),
  })

  /** The index's REST address. The token is sent there, so it is a variable and must be Upstash's. */
  function restUrl(): string {
    let url: URL
    try {
      url = new URL(String(ctx.env.UPSTASH_VECTOR_REST_URL ?? '').trim())
    } catch {
      throw new Error('UPSTASH_VECTOR_REST_URL must be the REST URL from the Upstash console')
    }
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.upstash.io')) {
      throw new Error('UPSTASH_VECTOR_REST_URL must be an https://*.upstash.io URL')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error(
        'UPSTASH_VECTOR_REST_URL must be an address alone, with no sign-in, ? or # part',
      )
    }
    return url.origin
  }

  const base = restUrl()
  const headers = { Authorization: `Bearer ${key}` }
  const namespace = placeName(ctx.config.namespace, 'Namespace')
  const path = (command: string) =>
    `${base}/${command}${namespace ? `/${encodeURIComponent(namespace)}` : ''}`
  // The REST API answers `{ result }`; the bare value is read too.
  const result = (raw: unknown): unknown => (isRecord(raw) && 'result' in raw ? raw.result : raw)

  switch (action) {
    case 'Upsert': {
      const stored = vectorsToStore().map((vector) => ({
        id: vector.id,
        vector: vector.values,
        ...(vector.metadata ? { metadata: vector.metadata } : {}),
      }))
      const raw = await call('POST', path('upsert'), headers, stored)
      return { ...empty, count: stored.length, data: rest(raw) }
    }
    case 'Query': {
      const body: Json = {
        vector: numbers(ctx.config.vector, 'Vector'),
        topK,
        includeMetadata: withMetadata,
        includeVectors: withValues,
      }
      const filter = asText(ctx.config.filter).trim()
      if (filter) body.filter = filter
      const raw = await call('POST', path('query'), headers, body)
      const nearest = result(raw)
      const matches = (Array.isArray(nearest) ? nearest : []).filter(isRecord).map((match) => ({
        ...found(match.id, match.vector, match.metadata),
        score: typeof match.score === 'number' ? match.score : null,
      }))
      return withinLimit(
        {
          ...empty,
          matches,
          count: matches.length,
          data: isRecord(raw) ? rest(raw, 'result') : {},
        },
        FEWER,
      )
    }
    case 'Fetch': {
      const raw = await call('POST', path('fetch'), headers, {
        ids: idsOf(100),
        includeMetadata: true,
        includeVectors: withValues,
      })
      const stored = result(raw)
      // An id with no vector comes back as null.
      const vectors = (Array.isArray(stored) ? stored : [])
        .filter(isRecord)
        .map((vector) => found(vector.id, vector.vector, vector.metadata))
      return withinLimit(
        {
          ...empty,
          vectors,
          count: vectors.length,
          data: isRecord(raw) ? rest(raw, 'result') : {},
        },
        FEWER,
      )
    }
    case 'Delete': {
      const ids = idsOf(1000)
      const raw = await call('POST', path('delete'), headers, { ids })
      return { ...empty, count: ids.length, data: rest(raw) }
    }
    default:
      throw new Error(`Upstash Vector: unknown action "${action}"`)
  }
}
