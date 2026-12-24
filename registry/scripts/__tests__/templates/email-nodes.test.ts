import { beforeEach, describe, expect, it, vi } from 'vitest'
import postmark from '../../../nodes/postmark/1.0.0/template.js'
import mailgun from '../../../nodes/mailgun/1.0.0/template.js'
import brevo from '../../../nodes/brevo/1.0.0/template.js'
import whatsapp from '../../../nodes/whatsapp-business/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = (template: unknown, env: Record<string, string>) => (config: Record<string, unknown>) =>
  (template as Template)({ config, env })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Postmark', () => {
  const ask = run(postmark, { POSTMARK_SERVER_TOKEN: 'pm-server-token' })
  const reply = {
    To: 'ada@example.com',
    SubmittedAt: '2026-01-01T00:00:00Z',
    MessageID: 'm-1',
    ErrorCode: 0,
    Message: 'OK',
  }

  it('sends an email written here, with its token in the header Postmark reads', async () => {
    const fetchMock = mockFetch(reply)
    const output = await ask({
      action: 'Send Email',
      from: 'Team <hello@example.com>',
      to: 'ada@example.com, bob@example.com',
      cc: ['carol@example.com'],
      subject: 'Welcome',
      htmlBody: '<p>Hi</p>',
      replyTo: 'help@example.com',
      tag: 'welcome',
      metadata: '{"orderId":"42"}',
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.postmarkapp.com/email')
    expect(request.headers['X-Postmark-Server-Token']).toBe('pm-server-token')
    expect(request.body).toEqual({
      From: 'Team <hello@example.com>',
      To: 'ada@example.com,bob@example.com',
      Cc: 'carol@example.com',
      ReplyTo: 'help@example.com',
      Tag: 'welcome',
      Metadata: { orderId: '42' },
      Subject: 'Welcome',
      HtmlBody: '<p>Hi</p>',
    })
    expect(output).toEqual({
      messageId: 'm-1',
      to: 'ada@example.com',
      submittedAt: '2026-01-01T00:00:00Z',
      data: { ErrorCode: 0, Message: 'OK' },
    })
  })

  it.each([
    ['1234', { TemplateId: 1234 }],
    ['welcome-email', { TemplateAlias: 'welcome-email' }],
  ])('sends template %s by its id or its alias', async (template, expected) => {
    const fetchMock = mockFetch(reply)
    await ask({
      action: 'Send With Template',
      from: 'a@example.com',
      to: 'b@example.com',
      template,
    })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.postmarkapp.com/email/withTemplate')
    expect(request.body).toMatchObject({ ...expected, TemplateModel: {} })
  })

  it('keeps a name with a comma in it as one address', async () => {
    const fetchMock = mockFetch(reply)
    await ask({
      action: 'Send Email',
      from: 'a@example.com',
      to: '"Lovelace, Ada" <ada@example.com>, bob@example.com',
      cc: ['"Hopper, Grace" <grace@example.com>'],
      textBody: 'Hi',
    })
    expect(sent(fetchMock).body).toMatchObject({
      To: '"Lovelace, Ada" <ada@example.com>,bob@example.com',
      Cc: '"Hopper, Grace" <grace@example.com>',
    })
  })

  it('refuses a send Postmark answered 200 to but did not take', async () => {
    mockFetch({ ErrorCode: 406, Message: 'Inactive recipient' })
    await expect(
      ask({ action: 'Send Email', from: 'a@example.com', to: 'b@example.com', textBody: 'Hi' }),
    ).rejects.toThrow('Postmark API error (406): Inactive recipient')
  })

  it.each([
    [
      'more than 50 addresses',
      { to: Array.from({ length: 51 }, (_, at) => `p${at}@example.com`) },
      'To has more than 50 entries',
    ],
    [
      'a line break in an address',
      { to: 'a@example.com\nBcc: x@example.com' },
      'To must be on one line',
    ],
    ['no body', { to: 'b@example.com', textBody: ' ' }, 'write an HTML body or a text body'],
  ])('refuses %s before anything is sent', async (_name, config, message) => {
    const fetchMock = mockFetch(reply)
    await expect(
      ask({ action: 'Send Email', from: 'a@example.com', textBody: 'Hi', ...config }),
    ).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Mailgun', () => {
  const ask = run(mailgun, { MAILGUN_API_KEY: 'key-mailgun-secret' })
  const reply = { id: '<1@mg.example.com>', message: 'Queued. Thank you.' }
  const form = (fetchMock: ReturnType<typeof mockFetch>) => {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    return {
      url,
      init,
      form: init.body as FormData,
      headers: init.headers as Record<string, string>,
    }
  }

  it('posts a form to the region the domain lives in, signed in as "api"', async () => {
    const fetchMock = mockFetch(reply)
    const output = await ask({
      action: 'Send Email',
      domain: 'MG.example.com',
      region: 'EU',
      from: 'hello@mg.example.com',
      to: ['ada@example.com', 'bob@example.com'],
      subject: 'Welcome',
      text: 'Hi',
      replyTo: 'help@example.com',
      tags: '["welcome"]',
    })

    const request = form(fetchMock)
    expect(request.url).toBe('https://api.eu.mailgun.net/v3/mg.example.com/messages')
    expect(request.init.redirect).toBe('manual')
    expect(request.headers.Authorization).toBe(`Basic ${btoa('api:key-mailgun-secret')}`)
    // The form names its own content type: none is set over it.
    expect(request.headers['Content-Type']).toBeUndefined()
    expect(request.form.getAll('to')).toEqual(['ada@example.com', 'bob@example.com'])
    expect(request.form.get('subject')).toBe('Welcome')
    expect(request.form.get('text')).toBe('Hi')
    expect(request.form.get('h:Reply-To')).toBe('help@example.com')
    expect(request.form.getAll('o:tag')).toEqual(['welcome'])
    expect(output).toEqual({ id: '<1@mg.example.com>', message: 'Queued. Thank you.', data: {} })
  })

  it('sends a template with its values as JSON text', async () => {
    const fetchMock = mockFetch(reply)
    await ask({
      action: 'Send With Template',
      domain: 'mg.example.com',
      from: 'a@mg.example.com',
      to: 'b@example.com',
      template: 'welcome',
      variables: { name: 'Ada' },
    })
    const request = form(fetchMock)
    expect(request.url).toBe('https://api.mailgun.net/v3/mg.example.com/messages')
    expect(request.form.get('template')).toBe('welcome')
    expect(request.form.get('t:variables')).toBe('{"name":"Ada"}')
  })

  it.each([
    'mg.example.com/../../v4/x',
    'example.com#',
    'evil.example@mg.example.com',
    '..',
    'localhost',
  ])('refuses the domain %s, which would change where the key goes', async (domain) => {
    const fetchMock = mockFetch(reply)
    await expect(
      ask({ action: 'Send Email', domain, from: 'a@x.co', to: 'b@x.co', subject: 'S', text: 'T' }),
    ).rejects.toThrow('Mailgun: Domain must be your sending domain')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('takes the sign-in out of an error that repeats it', async () => {
    mockFetch({ message: `Forbidden for Basic ${btoa('api:key-mailgun-secret')}` }, 401)
    const failure = await ask({
      action: 'Send Email',
      domain: 'mg.example.com',
      from: 'a@x.co',
      to: 'b@x.co',
      subject: 'S',
      text: 'T',
    }).catch((error: Error) => error.message)
    expect(failure).toContain('Mailgun API error (401)')
    expect(failure).not.toContain(btoa('api:key-mailgun-secret'))
  })
})

describe('Brevo', () => {
  const ask = run(brevo, { BREVO_API_KEY: 'xkeysib-brevo-secret' })

  it('sends people as Brevo writes them, whichever way they were typed', async () => {
    const fetchMock = mockFetch({ messageId: '<m1@smtp-relay.brevo.com>' }, 201)
    const output = await ask({
      action: 'Send Email',
      from: 'Team <hello@example.com>',
      to: 'Ada Lovelace <ada@example.com>, bob@example.com',
      cc: [{ email: 'carol@example.com', name: 'Carol' }],
      replyTo: 'help@example.com',
      subject: 'Welcome',
      htmlContent: '<p>Hi</p>',
      tags: 'welcome',
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(request.headers['api-key']).toBe('xkeysib-brevo-secret')
    expect(request.body).toEqual({
      sender: { email: 'hello@example.com', name: 'Team' },
      to: [{ email: 'ada@example.com', name: 'Ada Lovelace' }, { email: 'bob@example.com' }],
      cc: [{ email: 'carol@example.com', name: 'Carol' }],
      replyTo: { email: 'help@example.com' },
      subject: 'Welcome',
      htmlContent: '<p>Hi</p>',
      tags: ['welcome'],
    })
    expect(output).toEqual({ messageId: '<m1@smtp-relay.brevo.com>', data: {} })
  })

  it('reads a name with a comma in it as one person', async () => {
    const fetchMock = mockFetch({ messageId: 'm3' }, 201)
    await ask({
      action: 'Send Email',
      from: 'a@example.com',
      to: '"Lovelace, Ada" <ada@example.com>, bob@example.com',
      subject: 'S',
      textContent: 'T',
    })
    expect(sent(fetchMock).body).toMatchObject({
      to: [{ email: 'ada@example.com', name: 'Lovelace, Ada' }, { email: 'bob@example.com' }],
    })
  })

  it('sends a template with its values, leaving sender and subject to the template', async () => {
    const fetchMock = mockFetch({ messageId: 'm2' }, 201)
    await ask({
      action: 'Send With Template',
      to: 'ada@example.com',
      templateId: '12',
      params: '{"name":"Ada"}',
    })
    expect(sent(fetchMock).body).toEqual({
      to: [{ email: 'ada@example.com' }],
      templateId: 12,
      params: { name: 'Ada' },
    })
  })

  it.each([
    [
      'a send with no sender',
      { action: 'Send Email', to: 'a@x.co', subject: 'S', textContent: 'T' },
      'From is required',
    ],
    [
      'a template send with no template',
      { action: 'Send With Template', to: 'a@x.co' },
      'Template is required',
    ],
    [
      'more than 50 people',
      {
        action: 'Send Email',
        from: 'a@x.co',
        subject: 'S',
        textContent: 'T',
        to: Array.from({ length: 51 }, (_, at) => `p${at}@x.co`),
      },
      'To has more than 50 entries',
    ],
  ])('refuses %s before anything is sent', async (_name, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask(config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('WhatsApp Business', () => {
  const env = {
    WHATSAPP_ACCESS_TOKEN: 'EAAG-whatsapp-token',
    WHATSAPP_PHONE_NUMBER_ID: '106540352242922',
  }
  const ask = run(whatsapp, env)
  const reply = {
    messaging_product: 'whatsapp',
    contacts: [{ input: '+233201234567', wa_id: '233201234567' }],
    messages: [{ id: 'wamid.1' }],
  }

  it('sends text from the business number to a phone number', async () => {
    const fetchMock = mockFetch(reply)
    const output = await ask({
      action: 'Send Text',
      to: '+233 (20) 123-4567',
      body: 'Hello',
      previewUrl: true,
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://graph.facebook.com/v27.0/106540352242922/messages')
    expect(request.headers.Authorization).toBe('Bearer EAAG-whatsapp-token')
    expect(request.body).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '+233201234567',
      type: 'text',
      text: { body: 'Hello', preview_url: true },
    })
    expect(output).toEqual({
      messageId: 'wamid.1',
      waId: '233201234567',
      data: { messaging_product: 'whatsapp' },
    })
  })

  it('fills a template body with its values, in order', async () => {
    const fetchMock = mockFetch(reply)
    await ask({
      action: 'Send Template',
      to: '+233201234567',
      templateName: 'order_update',
      parameters: '["Ada", 42]',
    })
    expect(sent(fetchMock).body).toMatchObject({
      type: 'template',
      template: {
        name: 'order_update',
        language: { code: 'en_US' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Ada' },
              { type: 'text', text: '42' },
            ],
          },
        ],
      },
    })
  })

  it('falls back to en_US when the language is left blank', async () => {
    const fetchMock = mockFetch(reply)
    await ask({
      action: 'Send Template',
      to: '+233201234567',
      templateName: 't',
      languageCode: ' ',
    })
    expect(sent(fetchMock).body).toMatchObject({
      template: { name: 't', language: { code: 'en_US' } },
    })
  })

  it('sends the full components list in place of body values, when one is given', async () => {
    const fetchMock = mockFetch(reply)
    const components = [{ type: 'header', parameters: [{ type: 'text', text: 'Hi' }] }]
    await ask({
      action: 'Send Template',
      to: '233201234567',
      templateName: 't',
      languageCode: 'fr',
      parameters: ['x'],
      components,
    })
    expect(sent(fetchMock).body).toMatchObject({
      template: { name: 't', language: { code: 'fr' }, components },
    })
  })

  it.each([
    [
      'a number that is not a phone number',
      { to: 'ada@example.com', body: 'Hi' },
      'To must be a phone number',
    ],
    [
      'text longer than WhatsApp takes',
      { to: '+233201234567', body: 'x'.repeat(4097) },
      'longer than 4,096 characters',
    ],
  ])('refuses %s before anything is sent', async (_name, config, message) => {
    const fetchMock = mockFetch(reply)
    await expect(ask({ action: 'Send Text', ...config })).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['', '1065/../me', 'abc'])(
    'refuses the phone number ID "%s", which is part of the address',
    async (id) => {
      const fetchMock = mockFetch(reply)
      await expect(
        run(whatsapp, { ...env, WHATSAPP_PHONE_NUMBER_ID: id })({
          action: 'Send Text',
          to: '+233201234567',
          body: 'Hi',
        }),
      ).rejects.toThrow('WHATSAPP_PHONE_NUMBER_ID must be')
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )
})
