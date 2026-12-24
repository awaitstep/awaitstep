export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Pipedrive'
  const key = String(ctx.env.PIPEDRIVE_API_TOKEN ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(
      `${SERVICE}: PIPEDRIVE_API_TOKEN is empty, or has a space or a line break in it`,
    )
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: PIPEDRIVE_API_TOKEN is too short to be a key`)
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

  /** One of a setting's own choices; empty is unset. */
  function choice(value: unknown, label: string, choices: string[]): string {
    const text = asText(value).trim()
    if (text !== '' && !choices.includes(text)) {
      throw new Error(`${SERVICE}: ${label} must be one of ${choices.join(', ')}`)
    }
    return text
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

  const api = 'https://api.pipedrive.com/api/v2'
  const headers = { 'x-api-token': key }
  const ID_MOST = 2_000_000_000

  /** A record's id, from a setting. */
  function link(value: unknown, label: string, name: string): Json {
    const id = whole(value, label, 1, ID_MOST)
    return id === undefined ? {} : { [name]: id }
  }

  function person(): Json {
    const name = line(ctx.config.name, 'Name', 255)
    const email = line(ctx.config.email, 'Email', 320)
    const phone = line(ctx.config.phone, 'Phone', 64)
    return {
      ...(name ? { name } : {}),
      ...(email ? { emails: [{ value: email, primary: true }] } : {}),
      ...(phone ? { phones: [{ value: phone, primary: true }] } : {}),
      ...link(ctx.config.orgId, 'Organization', 'org_id'),
      ...link(ctx.config.ownerId, 'Owner', 'owner_id'),
    }
  }

  function deal(): Json {
    const title = line(ctx.config.title, 'Title', 255)
    const currency = line(ctx.config.currency, 'Currency', 3).toUpperCase()
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      throw new Error('Pipedrive: Currency must be a three-letter code, such as USD')
    }
    const status = choice(ctx.config.status, 'Status', ['open', 'won', 'lost'])
    const given = ctx.config.value
    const amount = typeof given === 'number' ? String(given) : asText(given).trim()
    // Only a written number counts: true and a blank would each read as one otherwise.
    if (amount !== '' && !/^\d+(\.\d+)?$/.test(amount)) {
      throw new Error('Pipedrive: Value must be a number, zero or more')
    }
    const value = amount === '' ? undefined : Number(amount)
    return {
      ...(title ? { title } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(currency ? { currency } : {}),
      ...(status ? { status } : {}),
      ...link(ctx.config.personId, 'Person', 'person_id'),
      ...link(ctx.config.orgId, 'Organization', 'org_id'),
      ...link(ctx.config.stageId, 'Stage', 'stage_id'),
      ...link(ctx.config.pipelineId, 'Pipeline', 'pipeline_id'),
      ...link(ctx.config.ownerId, 'Owner', 'owner_id'),
    }
  }

  async function save(method: string, path: string, body: Json, named: string) {
    if (method === 'POST' && !body[named]) {
      throw new Error(`Pipedrive: ${named === 'name' ? 'Name' : 'Title'} is required`)
    }
    if (Object.keys(body).length === 0)
      throw new Error('Pipedrive: fill in at least one thing to change')
    const raw = await call(method, `${api}/${path}`, headers, body)
    // Pipedrive says in the answer, too, whether it worked.
    if (isRecord(raw) && raw.success === false) {
      throw new Error(`Pipedrive API error: ${(reason(raw) || 'no reason given').slice(0, 300)}`)
    }
    const saved = isRecord(raw) && isRecord(raw.data) ? raw.data : {}
    return withinLimit(
      { id: typeof saved.id === 'number' ? saved.id : null, data: saved },
      'The record holds more than one step can return.',
    )
  }

  /** The record to change. */
  function target(): number {
    const id = whole(ctx.config.recordId, 'Record', 1, ID_MOST)
    if (id === undefined) throw new Error('Pipedrive: say which record to change, by its id')
    return id
  }

  switch (action) {
    case 'Create Person':
      return save('POST', 'persons', person(), 'name')
    case 'Update Person':
      return save('PATCH', `persons/${target()}`, person(), 'name')
    case 'Create Deal':
      return save('POST', 'deals', deal(), 'title')
    case 'Update Deal':
      return save('PATCH', `deals/${target()}`, deal(), 'title')
    default:
      throw new Error(`Pipedrive: unknown action "${action}"`)
  }
}
