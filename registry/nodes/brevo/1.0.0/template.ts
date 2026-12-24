export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Brevo'
  const key = String(ctx.env.BREVO_API_KEY ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: BREVO_API_KEY is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: BREVO_API_KEY is too short to be a key`)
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

  /** A JSON setting that must be an object. */
  function record(value: unknown, label: string): Json | undefined {
    const parsed = setting(value, label)
    if (parsed === undefined) return undefined
    if (!isRecord(parsed)) throw new Error(`${SERVICE}: ${label} must be an object`)
    return parsed
  }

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

  /** Text cut at its commas, leaving alone a comma inside quotes or angle brackets (a name written "Last, First"). One pass, whatever the text. */
  function atCommas(text: string): string[] {
    const parts: string[] = []
    let from = 0
    let quoted = false
    let bracketed = false
    for (let at = 0; at < text.length; at++) {
      const sign = text[at]
      if (sign === '"' && !bracketed) quoted = !quoted
      else if (sign === '<' && !quoted) bracketed = true
      else if (sign === '>' && !quoted) bracketed = false
      else if (sign === ',' && !quoted && !bracketed) {
        parts.push(text.slice(from, at))
        from = at + 1
      }
    }
    return [...parts, text.slice(from)]
  }

  /** Who a send goes to: a list, or text with commas between them. Held to 50, whichever way they are written. */
  function entries(value: unknown, label: string): unknown[] {
    const MOST = 50
    // Fifty addresses with their names fit well inside this; longer text is not read at all.
    if (typeof value === 'string' && value.length > 20_000) {
      throw new Error(`${SERVICE}: ${label} is longer than 20,000 characters`)
    }
    // Text is a list only when it is written as one; anything else is read as addresses.
    const given =
      typeof value === 'string' && !value.trim().startsWith('[') ? [value] : listOf(value, label)
    if (given.length > MOST) throw new Error(`${SERVICE}: ${label} has more than ${MOST} entries`)
    const found = given
      .flatMap((entry) => (typeof entry === 'string' ? atCommas(entry) : [entry]))
      .filter((entry) => asText(entry).trim() !== '')
    if (found.length > MOST) throw new Error(`${SERVICE}: ${label} has more than ${MOST} entries`)
    return found
  }

  /** One email address and no more: two in one entry would be counted as one. */
  function oneEmail(text: string, label: string): string {
    if (!/^[^\s,;<>@"]+@[^\s,;<>@"]+$/.test(text)) {
      throw new Error(`${SERVICE}: ${label} has an entry that is not one email address`)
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

  /** A person: an address, a name with the address in angle brackets, or an object with email and name. */
  function person(entry: unknown, label: string): Json {
    if (isRecord(entry)) {
      const email = oneEmail(line(entry.email, label, 320), label)
      const name = line(entry.name, label, 70)
      return name ? { email, name } : { email }
    }
    const text = line(entry, label, 400)
    const named = /^([^<>]*)<([^<>]*)>$/.exec(text)
    if (!named) return { email: oneEmail(text, label) }
    const email = oneEmail(named[2].trim(), label)
    const name = named[1].trim().replace(/^"|"$/g, '').slice(0, 70)
    return name ? { email, name } : { email }
  }

  function people(value: unknown, label: string): Json[] {
    return entries(value, label).map((entry) => person(entry, label))
  }

  const to = people(ctx.config.to, 'To')
  const cc = people(ctx.config.cc, 'Cc')
  const bcc = people(ctx.config.bcc, 'Bcc')
  if (to.length === 0) throw new Error('Brevo: To is required')
  // A send reaches people and is paid for: how many it reaches is held here.
  if (to.length + cc.length + bcc.length > 50) {
    throw new Error('Brevo: at most 50 addresses in To, Cc and Bcc together')
  }
  const from = line(ctx.config.from, 'From', 400)
  const replyTo = line(ctx.config.replyTo, 'Reply to', 400)
  const subject = line(ctx.config.subject, 'Subject', 998)
  const tags = listOf(ctx.config.tags, 'Tags')
    .map((tag) => line(tag, 'Tags', 128))
    .filter((tag) => tag !== '')
  if (tags.length > 10) throw new Error('Brevo: at most 10 tags')
  const message: Json = {
    to,
    ...(from ? { sender: person(from, 'From') } : {}),
    ...(cc.length ? { cc } : {}),
    ...(bcc.length ? { bcc } : {}),
    ...(replyTo ? { replyTo: person(replyTo, 'Reply to') } : {}),
    ...(subject ? { subject } : {}),
    ...(tags.length ? { tags } : {}),
  }

  async function send(body: Json) {
    const raw = await call(
      'POST',
      'https://api.brevo.com/v3/smtp/email',
      { 'api-key': key, Accept: 'application/json' },
      body,
    )
    const answer = isRecord(raw) ? raw : {}
    return withinLimit(
      { messageId: asText(answer.messageId), data: rest(raw, 'messageId') },
      'Brevo answered with more than a send should.',
    )
  }

  switch (action) {
    case 'Send Email': {
      if (!from) throw new Error('Brevo: From is required')
      if (!subject) throw new Error('Brevo: Subject is required')
      const html = asText(ctx.config.htmlContent)
      const text = asText(ctx.config.textContent)
      if (html.trim() === '' && text.trim() === '') {
        throw new Error('Brevo: write an HTML body or a text body')
      }
      return send({
        ...message,
        ...(html.trim() ? { htmlContent: html } : {}),
        ...(text.trim() ? { textContent: text } : {}),
      })
    }
    case 'Send With Template': {
      const templateId = whole(ctx.config.templateId, 'Template', 1, 2_000_000_000)
      if (templateId === undefined) throw new Error('Brevo: Template is required')
      const params = record(ctx.config.params, 'Template values')
      return send({ ...message, templateId, ...(params ? { params } : {}) })
    }
    default:
      throw new Error(`Brevo: unknown action "${action}"`)
  }
}
