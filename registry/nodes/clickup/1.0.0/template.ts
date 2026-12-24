export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'ClickUp'
  const key = String(ctx.env.CLICKUP_API_TOKEN ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: CLICKUP_API_TOKEN is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: CLICKUP_API_TOKEN is too short to be a key`)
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

  /** A whole number within bounds; empty is unset. A setting can be filled by a run's data, so the bounds are held here. */
  function whole(value: unknown, label: string, least: number, most: number): number | undefined {
    const text = typeof value === 'number' ? String(value) : asText(value).trim()
    if (text === '') return undefined
    // Only digits count: true, a blank and a list would each read as a number otherwise.
    const number = /^-?\d+$/.test(text) && typeof value !== 'boolean' ? Number(text) : NaN
    if (!Number.isInteger(number) || number < least || number > most) {
      throw new Error(`${SERVICE}: ${label} must be a whole number from ${least} to ${most}`)
    }
    return number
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

  /** Text on one line and of a sane length: a line break would start a new field where it is sent. */
  function line(value: unknown, label: string, most: number): string {
    const text = asText(value).trim()
    if (/[\r\n]/.test(text)) throw new Error(`${SERVICE}: ${label} must be on one line`)
    if (text.length > most) {
      throw new Error(`${SERVICE}: ${label} is longer than ${most} characters`)
    }
    return text
  }

  function need(text: string, label: string): string {
    if (text === '') throw new Error(`${SERVICE}: ${label} is required`)
    return text
  }

  /** A piece of an address, made only of what the service's ids are made of, so it stays in its place. */
  function pathPiece(value: unknown, label: string, shape: RegExp): string {
    const text = asText(value).trim()
    if (text === '') throw new Error(`${SERVICE}: ${label} is required`)
    if (!shape.test(text)) throw new Error(`${SERVICE}: ${label} is not a valid id`)
    return text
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

  const api = 'https://api.clickup.com/api/v2'
  // A personal token is sent as it is, with no word before it.
  const headers = { Authorization: key }

  /** A due date as ClickUp takes it: the time in milliseconds, and whether a time of day was given. */
  function dueDate(value: unknown): Json {
    const text = typeof value === 'number' ? String(value) : asText(value).trim()
    if (text === '') return {}
    // Digits alone are a time in milliseconds, the way a step works one out.
    if (/^\d{11,14}$/.test(text)) return { due_date: Number(text) }
    const time = /^\d{4}-\d{2}-\d{2}/.test(text) ? Date.parse(text) : NaN
    if (!Number.isSafeInteger(time) || time < 0) {
      throw new Error(
        'ClickUp: Due date must be a date such as 2026-01-31, a date and time such as 2026-01-31T15:00:00Z, or a time in milliseconds',
      )
    }
    return { due_date: time, due_date_time: text.length > 10 }
  }

  /** People, by their ClickUp user ids. */
  function people(value: unknown, label: string): number[] {
    const ids = listOf(value, label).map((id) =>
      typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id.trim()))
        ? Number(id)
        : NaN,
    )
    if (ids.length > 100 || ids.some((id) => !Number.isSafeInteger(id) || id < 0)) {
      throw new Error(
        `ClickUp: ${label} must be a list of up to 100 user ids, which are whole numbers`,
      )
    }
    return ids
  }

  function fields(): Json {
    const name = line(ctx.config.name, 'Name', 2000)
    const description = asText(ctx.config.description)
    const status = line(ctx.config.status, 'Status', 255)
    const priority = whole(ctx.config.priority, 'Priority', 1, 4)
    return {
      ...(name ? { name } : {}),
      ...(description.trim() ? { description } : {}),
      ...(status ? { status } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...dueDate(ctx.config.dueDate),
    }
  }

  function task(raw: unknown) {
    const found = isRecord(raw) ? raw : {}
    return withinLimit(
      {
        id: asText(found.id),
        name: asText(found.name),
        status: isRecord(found.status) ? asText(found.status.status) : '',
        url: asText(found.url),
        data: rest(raw, 'id', 'name', 'url'),
      },
      'The task holds more than one step can return.',
    )
  }

  switch (action) {
    case 'Create Task': {
      const listId = pathPiece(ctx.config.listId, 'List', /^\d{1,20}$/)
      const body = fields()
      need(asText(body.name), 'Name')
      const assignees = people(ctx.config.assignees, 'Assignees')
      const tags = listOf(ctx.config.tags, 'Tags')
        .map((tag) => line(tag, 'Tags', 255))
        .filter((tag) => tag !== '')
      if (tags.length > 50) throw new Error('ClickUp: at most 50 tags')
      return task(
        await call('POST', `${api}/list/${listId}/task`, headers, {
          ...body,
          ...(assignees.length ? { assignees } : {}),
          ...(tags.length ? { tags } : {}),
        }),
      )
    }
    case 'Update Task': {
      const taskId = pathPiece(ctx.config.taskId, 'Task', /^[A-Za-z0-9_-]{1,64}$/)
      const add = people(ctx.config.assignees, 'Add assignees')
      const rem = people(ctx.config.removeAssignees, 'Remove assignees')
      const body: Json = {
        ...fields(),
        ...(add.length || rem.length ? { assignees: { add, rem } } : {}),
      }
      if (Object.keys(body).length === 0)
        throw new Error('ClickUp: fill in at least one thing to change')
      return task(await call('PUT', `${api}/task/${taskId}`, headers, body))
    }
    case 'Get Task': {
      const taskId = pathPiece(ctx.config.taskId, 'Task', /^[A-Za-z0-9_-]{1,64}$/)
      return task(await call('GET', `${api}/task/${taskId}`, headers))
    }
    default:
      throw new Error(`ClickUp: unknown action "${action}"`)
  }
}
