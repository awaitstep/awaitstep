export default async function (ctx: any) {
  type Json = Record<string, unknown>
  const SERVICE = 'Cal.com'
  const key = String(ctx.env.CALCOM_API_KEY ?? '').trim()
  const action = String(ctx.config.action ?? '')
  // A key with a space or a line break in it cannot be sent, and the refusal would repeat it.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(`${SERVICE}: CALCOM_API_KEY is empty, or has a space or a line break in it`)
  }
  // A secret is taken out of what a step stores only when it is long enough not to be a common word.
  if (key.length < 8) throw new Error(`${SERVICE}: CALCOM_API_KEY is too short to be a key`)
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

  const api = 'https://api.cal.com/v2'
  // Cal.com asks each call to name the version of the API it was written for.
  const headers = (version: string) => ({
    Authorization: `Bearer ${key}`,
    'cal-api-version': version,
  })

  /** A date and time setting, sent as Cal.com reads it. */
  function moment(value: unknown, label: string): string {
    const text = line(value, label, 64)
    if (text && Number.isNaN(Date.parse(text))) {
      throw new Error(`Cal.com: ${label} must be a date and time, such as 2026-01-31T09:00:00Z`)
    }
    return text ? new Date(text).toISOString() : ''
  }

  /** What an answer holds under data, once Cal.com has said it worked. */
  function dataOf(raw: unknown): unknown {
    if (isRecord(raw) && raw.status === 'error') {
      throw new Error(`Cal.com API error: ${(reason(raw) || 'no reason given').slice(0, 300)}`)
    }
    return isRecord(raw) ? raw.data : undefined
  }

  const empty = {
    eventTypes: [] as Json[],
    bookings: [] as Json[],
    count: 0,
    nextCursor: null as string | null,
    uid: '',
    status: '',
  }
  const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null)
  const TOO_LARGE = 'Ask for fewer results.'

  switch (action) {
    case 'List Event Types': {
      const query = new URLSearchParams()
      const username = line(ctx.config.username, 'Username', 255)
      const eventSlug = line(ctx.config.eventSlug, 'Event slug', 255)
      if (eventSlug && !username) throw new Error('Cal.com: Event slug needs a Username')
      if (username) query.set('username', username)
      if (eventSlug) query.set('eventSlug', eventSlug)
      const text = query.toString()
      const raw = await call(
        'GET',
        `${api}/event-types${text ? `?${text}` : ''}`,
        headers('2026-06-12'),
      )
      const found = dataOf(raw)
      const eventTypes = (Array.isArray(found) ? found : []).filter(isRecord).map((type) => ({
        id: numberOrNull(type.id),
        title: asText(type.title).slice(0, 500),
        slug: asText(type.slug),
        lengthInMinutes: numberOrNull(type.lengthInMinutes),
        description: asText(type.description).slice(0, 2000),
        bookingUrl: asText(type.bookingUrl),
      }))
      return withinLimit({ ...empty, eventTypes, count: eventTypes.length }, TOO_LARGE)
    }
    case 'List Bookings': {
      const query = new URLSearchParams()
      const status =
        choice(ctx.config.status, 'Status', [
          'Any',
          'upcoming',
          'recurring',
          'past',
          'cancelled',
          'unconfirmed',
        ]) || 'Any'
      if (status !== 'Any') query.set('status', status)
      const attendeeEmail = line(ctx.config.attendeeEmail, 'Attendee email', 320)
      if (attendeeEmail) query.set('attendeeEmail', attendeeEmail)
      const eventTypeId = whole(ctx.config.eventTypeId, 'Event type', 1, 2_000_000_000)
      if (eventTypeId !== undefined) query.set('eventTypeId', String(eventTypeId))
      const afterStart = moment(ctx.config.afterStart, 'Starts after')
      if (afterStart) query.set('afterStart', afterStart)
      const beforeEnd = moment(ctx.config.beforeEnd, 'Ends before')
      if (beforeEnd) query.set('beforeEnd', beforeEnd)
      const sort =
        choice(ctx.config.sort, 'Order', ['Earliest first', 'Latest first']) || 'Earliest first'
      query.set('sortStart', sort === 'Latest first' ? 'desc' : 'asc')
      query.set('limit', String(whole(ctx.config.limit, 'Results', 1, 100) ?? 50))
      const cursor = line(ctx.config.cursor, 'Cursor', 500)
      if (cursor) query.set('cursor', cursor)
      const raw = await call('GET', `${api}/bookings?${query}`, headers('2026-05-01'))
      const found = dataOf(raw)
      const pagination = isRecord(raw) && isRecord(raw.pagination) ? raw.pagination : {}
      const bookings = (Array.isArray(found) ? found : []).filter(isRecord).map((booking) => ({
        id: numberOrNull(booking.id),
        uid: asText(booking.uid),
        title: asText(booking.title).slice(0, 500),
        status: asText(booking.status),
        start: asText(booking.start),
        end: asText(booking.end),
        eventTypeId: isRecord(booking.eventType)
          ? numberOrNull(booking.eventType.id)
          : numberOrNull(booking.eventTypeId),
        location: asText(booking.location).slice(0, 2000),
        attendees: (Array.isArray(booking.attendees) ? booking.attendees : [])
          .filter(isRecord)
          .slice(0, 100)
          .map((attendee) => ({
            name: asText(attendee.name).slice(0, 500),
            email: asText(attendee.email),
            timeZone: asText(attendee.timeZone),
          })),
      }))
      return withinLimit(
        {
          ...empty,
          bookings,
          count: bookings.length,
          nextCursor: typeof pagination.nextCursor === 'string' ? pagination.nextCursor : null,
        },
        TOO_LARGE,
      )
    }
    case 'Cancel Booking': {
      const uid = pathPiece(ctx.config.bookingUid, 'Booking', /^[A-Za-z0-9_-]{1,100}$/)
      const cancellationReason = asText(ctx.config.cancellationReason).trim()
      if (cancellationReason.length > 10_000) {
        throw new Error('Cal.com: Reason is longer than 10,000 characters')
      }
      const raw = await call('POST', `${api}/bookings/${uid}/cancel`, headers('2026-02-25'), {
        ...(cancellationReason ? { cancellationReason } : {}),
        ...(isOn(ctx.config.cancelSubsequentBookings) ? { cancelSubsequentBookings: true } : {}),
      })
      const found = dataOf(raw)
      // One booking comes back, or each booking of a repeating one.
      const first = Array.isArray(found) ? found[0] : found
      return withinLimit(
        { ...empty, uid, status: isRecord(first) ? asText(first.status) : '' },
        TOO_LARGE,
      )
    }
    default:
      throw new Error(`Cal.com: unknown action "${action}"`)
  }
}
