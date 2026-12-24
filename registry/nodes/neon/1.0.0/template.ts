export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Neon'
  const key = String(ctx.env.NEON_DATABASE_URL ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: NEON_DATABASE_URL is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: NEON_DATABASE_URL is too short to be a key`)
  // What must never show in an output or an error.
  const secrets: string[] = [key]

  const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  const asText = (value: unknown): string =>
    value === null || value === undefined
      ? ''
      : typeof value === 'string'
        ? value
        : JSON.stringify(value)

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

  /** Why the service refused, in its own words, whichever way it writes errors. */
  function reason(data: unknown): string {
    if (!isRecord(data)) return ''
    const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
    const error = first(data.errors) ?? data.error
    const detail = first(data.details) ?? first(data.detail)
    const said = [
      isRecord(error) ? (error.long_message ?? error.message) : error,
      data.error_description,
      isRecord(data.message) ? JSON.stringify(data.message) : data.message,
      data.Message,
      data.err,
      data.title,
    ].find((value) => typeof value === 'string' && value !== '')
    const more = isRecord(detail) ? (detail.message ?? detail.msg) : detail
    return [said, more].filter((value) => typeof value === 'string' && value !== '').join(': ')
  }

  /** Each secret taken out of text, as it is and as it reads inside an address. */
  const redacted = (text: string): string =>
    secrets
      .filter((secret) => secret.length >= 8)
      .reduce(
        (kept, secret) =>
          kept
            .split(secret)
            .join('[redacted]')
            .split(encodeURIComponent(secret))
            .join('[redacted]'),
        text,
      )

  /** The secrets taken out of every text in an answer. Done after parsing, so no way of escaping them in JSON hides them. */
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
    heard?: (headers: Headers) => void,
  ): Promise<unknown> {
    const form = body instanceof FormData
    let response: Response
    try {
      response = await fetch(url, {
        method,
        // A redirect would carry the request, and what is in it, somewhere else.
        redirect: 'manual',
        // A form names its own content type, with the boundary between its parts.
        headers: form ? headers : { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : form ? body : JSON.stringify(body),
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
    // What a step returns or throws is stored: the secrets are taken out, should the service repeat them.
    const text = await read(response)
    let data: unknown
    try {
      data = clean(JSON.parse(text))
    } catch {
      data = undefined
    }
    if (response.ok) heard?.(response.headers)
    if (!response.ok) {
      throw new Error(
        `${SERVICE} API error (${response.status}): ${(reason(data) || redacted(text).trim()).slice(0, 300) || response.statusText}`,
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
    if (new TextEncoder().encode(JSON.stringify(output)).length > 900_000) {
      throw new Error(`${SERVICE}: the answer is too large for one step. ${instead}`)
    }
    return output
  }

  /** Where Neon takes a query over HTTPS: the database's own host, with its first part replaced. */
  function queryAddress(): string {
    const NOT_ONE =
      'NEON_DATABASE_URL must be the connection string from Neon, postgresql://user:password@host/database'
    if (!/^postgres(ql)?:\/\//.test(key)) throw new Error(NOT_ONE)
    let url: URL
    try {
      url = new URL(`https://${key.slice(key.indexOf('://') + 3)}`)
    } catch {
      throw new Error(NOT_ONE)
    }
    if (!url.username || !url.password || url.pathname.length < 2) throw new Error(NOT_ONE)
    // The connection string holds the password: it is sent only to Neon.
    if (!url.hostname.endsWith('.neon.tech')) {
      throw new Error('NEON_DATABASE_URL must be a Neon address, ending in .neon.tech')
    }
    secrets.push(url.password)
    try {
      secrets.push(decodeURIComponent(url.password))
    } catch {
      // A password that is not written as an address part is already covered as it is.
    }
    return `https://${url.hostname.replace(/^[^.]+\./, 'api.')}/sql`
  }

  /** A list as Postgres writes an array, the way Neon's driver does: each entry quoted, a list inside as its own array. */
  function arrayText(list: unknown[]): string {
    const entries = list.map((entry) => {
      if (entry === null || entry === undefined) return 'NULL'
      if (Array.isArray(entry)) return arrayText(entry)
      return `"${(parameter(entry) ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    })
    return ['\x7b', entries.join(','), '\x7d'].join('')
  }

  /** A parameter as Postgres reads it, which is text: a list as an array, an object as JSON. */
  function parameter(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return arrayText(value)
    return typeof value === 'object' ? JSON.stringify(value) : String(value)
  }

  /** A value as it came back, which is text: numbers, true and false, and JSON are read; the rest stays text. */
  function typed(value: unknown, type: unknown): unknown {
    if (typeof value !== 'string') return value ?? null
    if (type === 16) return value === 't' || value === 'true'
    if (type === 114 || type === 3802) {
      try {
        return JSON.parse(value)
      } catch {
        return value
      }
    }
    // Whole and decimal numbers. One too large to hold exactly stays text.
    if (type === 20 || type === 21 || type === 23 || type === 26) {
      return Number.isSafeInteger(Number(value)) ? Number(value) : value
    }
    if (type === 700 || type === 701) return Number.isFinite(Number(value)) ? Number(value) : value
    return value
  }

  const address = queryAddress()

  switch (action) {
    case 'Run Query': {
      const query = asText(ctx.config.query)
      if (query.trim() === '') throw new Error('Neon: write a query')
      const given = setting(ctx.config.params, 'Parameters') ?? []
      if (!Array.isArray(given))
        throw new Error('Neon: Parameters must be a list, one entry for each $1, $2 …')
      const raw = await call(
        'POST',
        address,
        // The same request Neon's own driver sends.
        {
          'Neon-Connection-String': key,
          'Neon-Raw-Text-Output': 'true',
          'Neon-Array-Mode': 'true',
        },
        { query, params: given.map(parameter) },
      )
      const answer = isRecord(raw) ? raw : {}
      const fields = Array.isArray(answer.fields) ? answer.fields.filter(isRecord) : []
      const columns = fields.map((field) => asText(field.name))
      const rows = (Array.isArray(answer.rows) ? answer.rows : []).map((row) =>
        Array.isArray(row)
          ? Object.fromEntries(
              columns.map((name, at) => [name, typed(row[at], fields[at].dataTypeID)]),
            )
          : row,
      )
      return withinLimit(
        {
          rows,
          count: rows.length,
          rowsAffected: typeof answer.rowCount === 'number' ? answer.rowCount : null,
          columns,
        },
        'Ask for fewer rows or columns, with LIMIT or by naming the columns.',
      )
    }
    default:
      throw new Error(`Neon: unknown action "${action}"`)
  }
}
