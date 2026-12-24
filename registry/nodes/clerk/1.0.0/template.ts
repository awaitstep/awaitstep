export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Clerk'
  const key = String(ctx.env.CLERK_SECRET_KEY ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: CLERK_SECRET_KEY is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: CLERK_SECRET_KEY is too short to be a key`)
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

  /** A JSON setting that must be an object. */
  function record(value: unknown, label: string): Json | undefined {
    const parsed = setting(value, label)
    if (parsed === undefined) return undefined
    if (!isRecord(parsed)) throw new Error(`${SERVICE}: ${label} must be an object`)
    return parsed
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

  const api = 'https://api.clerk.com/v1/users'
  const headers = { Authorization: `Bearer ${key}` }

  /** What a workflow reads of a user. The rest (private data, sign-in details) is left at Clerk. */
  function user(raw: unknown) {
    const found = isRecord(raw) ? raw : {}
    const addresses = (Array.isArray(found.email_addresses) ? found.email_addresses : []).filter(
      isRecord,
    )
    const main =
      addresses.find((address) => address.id === found.primary_email_address_id) ?? addresses[0]
    const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)
    return withinLimit(
      {
        id: asText(found.id),
        email: main ? asText(main.email_address) : '',
        emailAddresses: addresses.slice(0, 50).map((address) => asText(address.email_address)),
        firstName: textOrNull(found.first_name),
        lastName: textOrNull(found.last_name),
        username: textOrNull(found.username),
        externalId: textOrNull(found.external_id),
        banned: found.banned === true,
        locked: found.locked === true,
        publicMetadata: isRecord(found.public_metadata) ? found.public_metadata : {},
        createdAt: typeof found.created_at === 'number' ? found.created_at : null,
      },
      "The user's public metadata holds more than one step can return.",
    )
  }

  /** The settings a user is created or changed with. Empty ones are left out. */
  function fields(): Json {
    const named: Record<string, string> = {
      username: line(ctx.config.username, 'Username', 255),
      first_name: line(ctx.config.firstName, 'First name', 255),
      last_name: line(ctx.config.lastName, 'Last name', 255),
      external_id: line(ctx.config.externalId, 'External id', 255),
    }
    return Object.fromEntries(Object.entries(named).filter(([, value]) => value !== ''))
  }

  const userId = () => pathPiece(ctx.config.userId, 'User', /^[A-Za-z0-9_]{1,100}$/)

  switch (action) {
    case 'Get User':
      return user(await call('GET', `${api}/${userId()}`, headers))
    case 'Create User': {
      const email = line(ctx.config.emailAddress, 'Email', 320)
      const publicMetadata = record(ctx.config.publicMetadata, 'Public metadata')
      return user(
        await call('POST', api, headers, {
          ...fields(),
          ...(email ? { email_address: [email] } : {}),
          ...(publicMetadata ? { public_metadata: publicMetadata } : {}),
          ...(isOn(ctx.config.skipPasswordRequirement) ? { skip_password_requirement: true } : {}),
        }),
      )
    }
    case 'Update User': {
      const id = userId()
      const body = fields()
      if (Object.keys(body).length === 0)
        throw new Error('Clerk: fill in at least one thing to change')
      return user(await call('PATCH', `${api}/${id}`, headers, body))
    }
    case 'Ban User':
      return user(await call('POST', `${api}/${userId()}/ban`, headers))
    default:
      throw new Error(`Clerk: unknown action "${action}"`)
  }
}
