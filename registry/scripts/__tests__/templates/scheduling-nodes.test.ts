import { beforeEach, describe, expect, it, vi } from 'vitest'
import calendly from '../../../nodes/calendly/1.0.0/template.js'
import calcom from '../../../nodes/cal-com/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = (template: unknown, env: Record<string, string>) => (config: Record<string, unknown>) =>
  (template as Template)({ config, env })

/** Answers each request in turn, and records what was sent. */
function mockFetchInTurn(...bodies: unknown[]) {
  const fetchMock = vi.fn()
  for (const body of bodies) {
    fetchMock.mockImplementationOnce(
      async () => new Response(JSON.stringify(body), { status: 200 }),
    )
  }
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}
const addressOf = (fetchMock: ReturnType<typeof vi.fn>, at: number) =>
  String(fetchMock.mock.calls[at][0])

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Calendly', () => {
  const ask = run(calendly, { CALENDLY_API_TOKEN: 'calendly-access-token' })
  const me = {
    resource: {
      uri: 'https://api.calendly.com/users/U1',
      current_organization: 'https://api.calendly.com/organizations/O1',
    },
  }

  it('finds whose account the token is for, then lists their bookings', async () => {
    const fetchMock = mockFetchInTurn(me, {
      collection: [
        {
          uri: 'https://api.calendly.com/scheduled_events/EV-1',
          name: 'Intro call',
          status: 'active',
          start_time: '2026-02-01T10:00:00.000000Z',
          end_time: '2026-02-01T10:30:00.000000Z',
          event_type: 'https://api.calendly.com/event_types/T1',
          location: {
            type: 'zoom_conference',
            join_url: 'https://zoom.example/j/1',
            data: { password: 'do-not-return' },
          },
          event_memberships: [{ user_email: 'host@example.com' }],
        },
      ],
      pagination: { count: 1, next_page_token: 'next-1' },
    })
    const output = await ask({
      action: 'List Bookings',
      status: 'active',
      minStartTime: '2026-02-01',
      inviteeEmail: 'ada@example.com',
      count: 5,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(addressOf(fetchMock, 0)).toBe('https://api.calendly.com/users/me')
    const address = new URL(addressOf(fetchMock, 1))
    expect(address.origin + address.pathname).toBe('https://api.calendly.com/scheduled_events')
    expect(Object.fromEntries(address.searchParams)).toEqual({
      user: 'https://api.calendly.com/users/U1',
      count: '5',
      status: 'active',
      min_start_time: '2026-02-01T00:00:00.000Z',
      invitee_email: 'ada@example.com',
      sort: 'start_time:asc',
    })
    expect(output).toMatchObject({
      bookings: [
        {
          uri: 'https://api.calendly.com/scheduled_events/EV-1',
          uuid: 'EV-1',
          name: 'Intro call',
          status: 'active',
          startTime: '2026-02-01T10:00:00.000000Z',
          endTime: '2026-02-01T10:30:00.000000Z',
          eventType: 'https://api.calendly.com/event_types/T1',
          location: { type: 'zoom_conference', location: '', joinUrl: 'https://zoom.example/j/1' },
        },
      ],
      count: 1,
      nextPageToken: 'next-1',
      eventTypes: [],
    })
    expect(JSON.stringify(output)).not.toContain('do-not-return')
  })

  it('lists the organization’s event types for an admin', async () => {
    const fetchMock = mockFetchInTurn(me, {
      collection: [
        {
          uri: 'https://api.calendly.com/event_types/T1',
          name: 'Intro',
          slug: 'intro',
          active: true,
          duration: 30,
          scheduling_url: 'https://calendly.com/acme/intro',
          kind: 'solo',
          secret: false,
        },
      ],
      pagination: { count: 1, next_page_token: null },
    })
    const output = await ask({
      action: 'List Event Types',
      scope: 'My organization',
      active: 'Active',
    })
    const address = new URL(addressOf(fetchMock, 1))
    expect(address.pathname).toBe('/event_types')
    expect(Object.fromEntries(address.searchParams)).toEqual({
      organization: 'https://api.calendly.com/organizations/O1',
      count: '20',
      active: 'true',
    })
    expect(output).toMatchObject({
      eventTypes: [
        {
          uri: 'https://api.calendly.com/event_types/T1',
          name: 'Intro',
          slug: 'intro',
          active: true,
          duration: 30,
          schedulingUrl: 'https://calendly.com/acme/intro',
          kind: 'solo',
        },
      ],
      count: 1,
      nextPageToken: null,
    })
  })

  it.each(['https://api.calendly.com/scheduled_events/EV-1', 'EV-1'])(
    'cancels the booking %s',
    async (booking) => {
      const fetchMock = mockFetch(
        { resource: { canceled_by: 'Host', reason: 'Sick', canceler_type: 'host' } },
        201,
      )
      const output = await ask({ action: 'Cancel Booking', booking, reason: 'Sick' })
      const request = sent(fetchMock)
      expect(request.url).toBe('https://api.calendly.com/scheduled_events/EV-1/cancellation')
      expect(request.method).toBe('POST')
      expect(request.body).toEqual({ reason: 'Sick' })
      expect(output).toMatchObject({
        canceledBy: 'Host',
        data: { reason: 'Sick', canceler_type: 'host' },
      })
    },
  )

  it.each([
    [
      'a booking id that would change the address',
      { action: 'Cancel Booking', booking: 'EV-1?x=1' },
      'Booking must be',
    ],
    [
      'more results than Calendly gives',
      { action: 'List Bookings', count: 500 },
      'Results must be a whole number from 1 to 100',
    ],
  ])('refuses %s', async (_name, config, message) => {
    mockFetchInTurn(me, { collection: [] })
    await expect(ask(config)).rejects.toThrow(message)
  })

  it('stops when Calendly does not say whose account the token is for', async () => {
    const fetchMock = mockFetchInTurn({ resource: { uri: 'https://elsewhere.example/users/U1' } })
    await expect(ask({ action: 'List Bookings' })).rejects.toThrow(
      'Calendly did not say whose account',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('Cal.com', () => {
  const ask = run(calcom, { CALCOM_API_KEY: 'cal_live_calcom_key' })

  it('lists bookings, naming the API version the call was written for', async () => {
    const fetchMock = mockFetch({
      status: 'success',
      data: [
        {
          id: 7,
          uid: 'bk_1',
          title: 'Intro',
          status: 'accepted',
          start: '2026-02-01T10:00:00.000Z',
          end: '2026-02-01T10:30:00.000Z',
          eventType: { id: 3, slug: 'intro' },
          location: 'https://meet.example.com/x',
          attendees: [
            { name: 'Ada', email: 'ada@example.com', timeZone: 'Africa/Accra', language: 'en' },
          ],
          hosts: [{ id: 1 }],
        },
      ],
      pagination: { nextCursor: 'c2', hasMore: true },
    })
    const output = await ask({
      action: 'List Bookings',
      status: 'upcoming',
      attendeeEmail: 'ada@example.com',
      eventTypeId: 3,
      afterStart: '2026-02-01',
      sort: 'Latest first',
      limit: 10,
    })

    const request = sent(fetchMock)
    const address = new URL(request.url)
    expect(address.origin + address.pathname).toBe('https://api.cal.com/v2/bookings')
    expect(Object.fromEntries(address.searchParams)).toEqual({
      status: 'upcoming',
      attendeeEmail: 'ada@example.com',
      eventTypeId: '3',
      afterStart: '2026-02-01T00:00:00.000Z',
      sortStart: 'desc',
      limit: '10',
    })
    expect(request.headers).toMatchObject({
      Authorization: 'Bearer cal_live_calcom_key',
      'cal-api-version': '2026-05-01',
    })
    expect(output).toEqual({
      eventTypes: [],
      bookings: [
        {
          id: 7,
          uid: 'bk_1',
          title: 'Intro',
          status: 'accepted',
          start: '2026-02-01T10:00:00.000Z',
          end: '2026-02-01T10:30:00.000Z',
          eventTypeId: 3,
          location: 'https://meet.example.com/x',
          attendees: [{ name: 'Ada', email: 'ada@example.com', timeZone: 'Africa/Accra' }],
        },
      ],
      count: 1,
      nextCursor: 'c2',
      uid: '',
      status: '',
    })
  })

  it('lists event types', async () => {
    const fetchMock = mockFetch({
      status: 'success',
      data: [
        {
          id: 3,
          title: 'Intro',
          slug: 'intro',
          lengthInMinutes: 30,
          description: 'A first call',
          bookingUrl: 'https://cal.com/ada/intro',
          hidden: false,
        },
      ],
    })
    const output = await ask({ action: 'List Event Types', username: 'ada', eventSlug: 'intro' })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.cal.com/v2/event-types?username=ada&eventSlug=intro')
    expect(request.headers['cal-api-version']).toBe('2026-06-12')
    expect(output).toMatchObject({
      eventTypes: [
        {
          id: 3,
          title: 'Intro',
          slug: 'intro',
          lengthInMinutes: 30,
          description: 'A first call',
          bookingUrl: 'https://cal.com/ada/intro',
        },
      ],
      count: 1,
    })
  })

  it('cancels a booking by its uid', async () => {
    const fetchMock = mockFetch({ status: 'success', data: { uid: 'bk_1', status: 'cancelled' } })
    const output = await ask({
      action: 'Cancel Booking',
      bookingUid: 'bk_1',
      cancellationReason: 'Sick',
      cancelSubsequentBookings: true,
    })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.cal.com/v2/bookings/bk_1/cancel')
    expect(request.headers['cal-api-version']).toBe('2026-02-25')
    expect(request.body).toEqual({ cancellationReason: 'Sick', cancelSubsequentBookings: true })
    expect(output).toMatchObject({ uid: 'bk_1', status: 'cancelled', bookings: [] })
  })

  it('fails the step when Cal.com answers 200 with an error', async () => {
    mockFetch({ status: 'error', error: { code: 'NOT_FOUND', message: 'Booking not found' } })
    await expect(ask({ action: 'Cancel Booking', bookingUid: 'bk_9' })).rejects.toThrow(
      'Cal.com API error: Booking not found',
    )
  })

  it.each([
    [
      'an event slug with no username',
      { action: 'List Event Types', eventSlug: 'intro' },
      'Event slug needs a Username',
    ],
    [
      'a booking uid that would change the address',
      { action: 'Cancel Booking', bookingUid: 'bk_1/../../me' },
      'Booking is not a valid id',
    ],
    [
      'more results than Cal.com gives',
      { action: 'List Bookings', limit: 101 },
      'Results must be a whole number from 1 to 100',
    ],
    [
      'a status Cal.com does not have',
      { action: 'List Bookings', status: 'upcoming,past' },
      'Status must be one of',
    ],
  ])('refuses %s before anything is sent', async (_name, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask(config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
