export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Qdrant'
  const key = String(ctx.env.QDRANT_API_KEY ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: QDRANT_API_KEY is empty, or has a space or a line break in it`)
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
    // Qdrant ids are whole numbers or UUIDs: a number typed as text is sent as a number.
    if (typeof id !== 'string' || !/^\d+$/.test(id)) return id
    if (!Number.isSafeInteger(Number(id))) {
      throw new Error(`Qdrant: the id ${id.slice(0, 40)} is too large a number to send exactly`)
    }
    return Number(id)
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

  /** The cluster's address. The key is sent there, so it is a variable, never a setting. */
  function clusterAddress(): string {
    let url: URL
    try {
      url = new URL(String(ctx.env.QDRANT_URL ?? '').trim())
    } catch {
      throw new Error('QDRANT_URL must be a web address, such as https://xyz.cloud.qdrant.io:6333')
    }
    const thisMachine =
      url.hostname === 'localhost' ||
      url.hostname === '[::1]' ||
      /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && thisMachine)) {
      throw new Error('QDRANT_URL must be an https:// address (http:// only for localhost)')
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('QDRANT_URL must be an address alone, with no sign-in, ? or # part')
    }
    return url.origin + url.pathname.replace(/\/+$/, '')
  }

  const collection = placeName(ctx.config.collection, 'Collection')
  if (!collection) throw new Error('Qdrant: name the collection')
  const points = `${clusterAddress()}/collections/${encodeURIComponent(collection)}/points`
  const headers = { 'api-key': key }
  const result = (raw: unknown): unknown => (isRecord(raw) ? raw.result : undefined)

  switch (action) {
    case 'Upsert': {
      const stored = vectorsToStore().map((vector) => ({
        id: vector.id,
        vector: vector.values,
        ...(vector.metadata ? { payload: vector.metadata } : {}),
      }))
      const raw = await call('PUT', `${points}?wait=true`, headers, { points: stored })
      return { ...empty, count: stored.length, data: rest(raw) }
    }
    case 'Query': {
      const body: Json = {
        query: numbers(ctx.config.vector, 'Vector'),
        limit: topK,
        with_payload: withMetadata,
        with_vector: withValues,
      }
      const filter = setting(ctx.config.filter, 'Filter')
      if (filter !== undefined) {
        if (!isRecord(filter)) throw new Error('Qdrant: Filter must be an object')
        if (Object.keys(filter).length > 0) body.filter = filter
      }
      const raw = await call('POST', `${points}/query`, headers, body)
      const answer = result(raw)
      const nearest = isRecord(answer) && Array.isArray(answer.points) ? answer.points : []
      const matches = nearest.filter(isRecord).map((point) => ({
        ...found(point.id, point.vector, point.payload),
        score: typeof point.score === 'number' ? point.score : null,
      }))
      return withinLimit(
        { ...empty, matches, count: matches.length, data: rest(raw, 'result') },
        FEWER,
      )
    }
    case 'Fetch': {
      const raw = await call('POST', points, headers, {
        ids: idsOf(100),
        with_payload: true,
        with_vector: withValues,
      })
      const answer = result(raw)
      const vectors = (Array.isArray(answer) ? answer : [])
        .filter(isRecord)
        .map((point) => found(point.id, point.vector, point.payload))
      return withinLimit(
        { ...empty, vectors, count: vectors.length, data: rest(raw, 'result') },
        FEWER,
      )
    }
    case 'Delete': {
      const ids = idsOf(1000)
      const raw = await call('POST', `${points}/delete?wait=true`, headers, { points: ids })
      return { ...empty, count: ids.length, data: rest(raw) }
    }
    default:
      throw new Error(`Qdrant: unknown action "${action}"`)
  }
}
