export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Turso'
  const key = String(ctx.env.TURSO_AUTH_TOKEN ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: TURSO_AUTH_TOKEN is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: TURSO_AUTH_TOKEN is too short to be a key`)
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

  /** The database's address. The token is sent there, so it is a variable and must be Turso's. */
  function databaseAddress(): string {
    let url: URL
    try {
      url = new URL(
        String(ctx.env.TURSO_DATABASE_URL ?? '')
          .trim()
          .replace(/^libsql:\/\//, 'https://'),
      )
    } catch {
      throw new Error(
        'TURSO_DATABASE_URL must be the database URL from Turso, such as libsql://name-org.turso.io',
      )
    }
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.turso.io')) {
      throw new Error(
        'TURSO_DATABASE_URL must be a libsql:// or https:// address ending in .turso.io',
      )
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('TURSO_DATABASE_URL must be an address alone, with no sign-in, ? or # part')
    }
    return url.origin
  }

  /** A parameter as the database's HTTP API writes values. */
  function sqlValue(value: unknown): Json {
    if (value === null || value === undefined) return { type: 'null' }
    if (typeof value === 'boolean') return { type: 'integer', value: value ? '1' : '0' }
    if (typeof value === 'number') {
      if (!Number.isFinite(value))
        throw new Error('Turso: a parameter is not a number that can be stored')
      // A whole number goes as text, so none of it is lost on the way.
      return Number.isSafeInteger(value)
        ? { type: 'integer', value: String(value) }
        : { type: 'float', value }
    }
    return { type: 'text', value: typeof value === 'string' ? value : JSON.stringify(value) }
  }

  /** A value as it came back. A whole number too large to hold exactly stays text; a blob stays base64. */
  function cell(value: unknown): unknown {
    if (!isRecord(value)) return value ?? null
    if (value.type === 'null') return null
    if (value.type === 'blob') return asText(value.base64)
    if (value.type === 'integer') {
      return Number.isSafeInteger(Number(value.value)) ? Number(value.value) : asText(value.value)
    }
    return value.value ?? null
  }

  const address = databaseAddress()

  switch (action) {
    case 'Run Query': {
      const sql = asText(ctx.config.query)
      if (sql.trim() === '') throw new Error('Turso: write a query')
      const given = setting(ctx.config.params, 'Parameters') ?? []
      if (!Array.isArray(given) && !isRecord(given)) {
        throw new Error('Turso: Parameters must be a list (for ?) or an object (for :name)')
      }
      const stmt: Json = Array.isArray(given)
        ? { sql, args: given.map(sqlValue) }
        : {
            sql,
            named_args: Object.entries(given).map(([name, value]) => ({
              name,
              value: sqlValue(value),
            })),
          }
      const raw = await call(
        'POST',
        `${address}/v2/pipeline`,
        { Authorization: `Bearer ${key}` },
        { requests: [{ type: 'execute', stmt }, { type: 'close' }] },
      )
      const results = isRecord(raw) && Array.isArray(raw.results) ? raw.results : []
      const first: Json = isRecord(results[0]) ? results[0] : {}
      if (first.type !== 'ok') {
        const said = isRecord(first.error) ? asText(first.error.message) : ''
        throw new Error(`Turso: the statement failed: ${said.slice(0, 300) || 'no reason given'}`)
      }
      const result: Json =
        isRecord(first.response) && isRecord(first.response.result) ? first.response.result : {}
      const columns = (Array.isArray(result.cols) ? result.cols : []).map((column) =>
        isRecord(column) ? asText(column.name) : '',
      )
      const rows = (Array.isArray(result.rows) ? result.rows : []).map((row) =>
        Array.isArray(row)
          ? Object.fromEntries(columns.map((name, at) => [name, cell(row[at])]))
          : row,
      )
      return withinLimit(
        {
          rows,
          count: rows.length,
          rowsAffected:
            typeof result.affected_row_count === 'number' ? result.affected_row_count : null,
          columns,
          lastInsertId:
            result.last_insert_rowid === null || result.last_insert_rowid === undefined
              ? null
              : asText(result.last_insert_rowid),
        },
        'Ask for fewer rows or columns, with LIMIT or by naming the columns.',
      )
    }
    default:
      throw new Error(`Turso: unknown action "${action}"`)
  }
}
