export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'WhatsApp'
  const key = String(ctx.env.WHATSAPP_ACCESS_TOKEN ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(
      `${SERVICE}: WHATSAPP_ACCESS_TOKEN is empty, or has a space or a line break in it`,
    )
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: WHATSAPP_ACCESS_TOKEN is too short to be a key`)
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
  const isOn = (value: unknown): boolean => value === true || value === 'true'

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

  // The number the messages come from is part of the address the token is sent to.
  const numberId = String(ctx.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim()
  if (!/^\d{5,20}$/.test(numberId)) {
    throw new Error('WHATSAPP_PHONE_NUMBER_ID must be the phone number ID from Meta, digits only')
  }
  const url = `https://graph.facebook.com/v27.0/${numberId}/messages`
  const to = asText(ctx.config.to).replace(/[\s()-]/g, '')
  if (!/^\+?\d{6,20}$/.test(to)) {
    throw new Error(
      'WhatsApp: To must be a phone number with its country code, such as +233201234567',
    )
  }

  async function send(message: Json) {
    const raw = await call(
      'POST',
      url,
      { Authorization: `Bearer ${key}` },
      { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...message },
    )
    const answer = isRecord(raw) ? raw : {}
    const first = (value: unknown): Json =>
      Array.isArray(value) && isRecord(value[0]) ? value[0] : {}
    return withinLimit(
      {
        messageId: asText(first(answer.messages).id),
        waId: asText(first(answer.contacts).wa_id),
        data: rest(raw, 'messages', 'contacts'),
      },
      'WhatsApp answered with more than a send should.',
    )
  }

  switch (action) {
    case 'Send Text': {
      const body = asText(ctx.config.body)
      if (body.trim() === '') throw new Error('WhatsApp: Message is required')
      if (body.length > 4096) throw new Error('WhatsApp: Message is longer than 4,096 characters')
      return send({
        type: 'text',
        text: { body, ...(isOn(ctx.config.previewUrl) ? { preview_url: true } : {}) },
      })
    }
    case 'Send Template': {
      const name = need(line(ctx.config.templateName, 'Template', 512), 'Template')
      const code = line(ctx.config.languageCode, 'Language', 20) || 'en_US'
      // The whole of the template's parts, when given; else the body's values, in order.
      const parts = setting(ctx.config.components, 'Components')
      if (parts !== undefined && !Array.isArray(parts)) {
        throw new Error('WhatsApp: Components must be a list')
      }
      const values = listOf(ctx.config.parameters, 'Body values').map((value) => asText(value))
      if (values.length > 100) throw new Error('WhatsApp: at most 100 body values')
      const components =
        parts ??
        (values.length
          ? [{ type: 'body', parameters: values.map((text) => ({ type: 'text', text })) }]
          : undefined)
      return send({
        type: 'template',
        template: { name, language: { code }, ...(components ? { components } : {}) },
      })
    }
    default:
      throw new Error(`WhatsApp: unknown action "${action}"`)
  }
}
