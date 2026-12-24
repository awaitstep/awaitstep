export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Calendly'
  const key = String(ctx.env.CALENDLY_API_TOKEN ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: CALENDLY_API_TOKEN is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: CALENDLY_API_TOKEN is too short to be a key`)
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

  const api = 'https://api.calendly.com'
  const headers = { Authorization: `Bearer ${key}` }

  /** Whose calendar to read: Calendly asks for the user or the organization by its address. */
  async function owner(): Promise<[string, string]> {
    const whose = choice(ctx.config.scope, 'Whose', ['Mine', 'My organization']) || 'Mine'
    const raw = await call('GET', `${api}/users/me`, headers)
    const me = isRecord(raw) && isRecord(raw.resource) ? raw.resource : {}
    const found = asText(whose === 'Mine' ? me.uri : me.current_organization)
    if (!found.startsWith(`${api}/`))
      throw new Error('Calendly did not say whose account this token is for')
    return [whose === 'Mine' ? 'user' : 'organization', found]
  }

  /** A date and time setting, sent as Calendly reads it. */
  function moment(value: unknown, label: string): string {
    const text = line(value, label, 64)
    if (text && Number.isNaN(Date.parse(text))) {
      throw new Error(`Calendly: ${label} must be a date and time, such as 2026-01-31T09:00:00Z`)
    }
    return text ? new Date(text).toISOString() : ''
  }

  async function list(path: string, filters: Record<string, string>) {
    const [name, address] = await owner()
    const query = new URLSearchParams()
    query.set(name, address)
    query.set('count', String(whole(ctx.config.count, 'Results', 1, 100) ?? 20))
    for (const [filter, value] of Object.entries(filters))
      if (value !== '') query.set(filter, value)
    const pageToken = line(ctx.config.pageToken, 'Page token', 500)
    if (pageToken) query.set('page_token', pageToken)
    const raw = await call('GET', `${api}/${path}?${query}`, headers)
    const answer = isRecord(raw) ? raw : {}
    const pagination = isRecord(answer.pagination) ? answer.pagination : {}
    return {
      items: (Array.isArray(answer.collection) ? answer.collection : []).filter(isRecord),
      nextPageToken:
        typeof pagination.next_page_token === 'string' ? pagination.next_page_token : null,
    }
  }

  const empty = {
    eventTypes: [] as Json[],
    bookings: [] as Json[],
    count: 0,
    nextPageToken: null as string | null,
    canceledBy: '',
    data: {} as Json,
  }
  const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null)
  const TOO_LARGE = 'Ask for fewer results.'

  switch (action) {
    case 'List Event Types': {
      const active = choice(ctx.config.active, 'Show', ['All', 'Active', 'Inactive']) || 'All'
      const found = await list('event_types', {
        active: active === 'All' ? '' : String(active === 'Active'),
      })
      const eventTypes = found.items.map((type) => ({
        uri: asText(type.uri),
        name: asText(type.name).slice(0, 500),
        slug: asText(type.slug),
        active: type.active === true,
        duration: numberOrNull(type.duration),
        schedulingUrl: asText(type.scheduling_url),
        kind: asText(type.kind),
      }))
      return withinLimit(
        { ...empty, eventTypes, count: eventTypes.length, nextPageToken: found.nextPageToken },
        TOO_LARGE,
      )
    }
    case 'List Bookings': {
      const status = choice(ctx.config.status, 'Status', ['Any', 'active', 'canceled']) || 'Any'
      const sort =
        choice(ctx.config.sort, 'Order', ['Earliest first', 'Latest first']) || 'Earliest first'
      const found = await list('scheduled_events', {
        status: status === 'Any' ? '' : status,
        min_start_time: moment(ctx.config.minStartTime, 'Starts after'),
        max_start_time: moment(ctx.config.maxStartTime, 'Starts before'),
        invitee_email: line(ctx.config.inviteeEmail, 'Invitee email', 320),
        sort: sort === 'Latest first' ? 'start_time:desc' : 'start_time:asc',
      })
      const bookings = found.items.map((event) => ({
        uri: asText(event.uri),
        // The last part of a booking's address is what Cancel Booking takes.
        uuid: asText(event.uri).split('/').pop() ?? '',
        name: asText(event.name).slice(0, 500),
        status: asText(event.status),
        startTime: asText(event.start_time),
        endTime: asText(event.end_time),
        eventType: asText(event.event_type),
        // Where it happens, without what lets someone in (a meeting's password stays at Calendly).
        location: isRecord(event.location)
          ? {
              type: asText(event.location.type),
              location: asText(event.location.location).slice(0, 2000),
              joinUrl: asText(event.location.join_url).slice(0, 2000),
            }
          : null,
      }))
      return withinLimit(
        { ...empty, bookings, count: bookings.length, nextPageToken: found.nextPageToken },
        TOO_LARGE,
      )
    }
    case 'Cancel Booking': {
      // A booking is named by its address or by the id at the end of it.
      const uuid = asText(ctx.config.booking).trim().replace(/\/+$/, '').split('/').pop() ?? ''
      if (!/^[A-Za-z0-9-]{1,64}$/.test(uuid)) {
        throw new Error("Calendly: Booking must be a booking's uri or the id at the end of it")
      }
      const reason = asText(ctx.config.reason).trim()
      if (reason.length > 10_000)
        throw new Error('Calendly: Reason is longer than 10,000 characters')
      const raw = await call(
        'POST',
        `${api}/scheduled_events/${uuid}/cancellation`,
        headers,
        reason ? { reason } : {},
      )
      const canceled = isRecord(raw) && isRecord(raw.resource) ? raw.resource : {}
      return withinLimit(
        { ...empty, canceledBy: asText(canceled.canceled_by), data: rest(canceled, 'canceled_by') },
        TOO_LARGE,
      )
    }
    default:
      throw new Error(`Calendly: unknown action "${action}"`)
  }
}
