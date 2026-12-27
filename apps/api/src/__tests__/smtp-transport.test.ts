import { createServer, type Server } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSmtpTransport, smtpSettingsFromEnv } from '../entry/smtp-transport.js'

const mail = { subject: 'Nightly sync failed', html: '<p>It failed</p>', text: 'It failed' }

let server: Server | undefined
afterEach(() => void server?.close())

/** A mail server with no TLS that keeps what it is told; `refuse` answers a command in its own way. */
async function mailServer(
  refuse: (line: string) => string | undefined = () => undefined,
  takesMs = 0,
) {
  const lines: string[] = []
  server = createServer((socket) => {
    let inData = false
    let rest = ''
    socket.write('220 mail.test ready\r\n')
    socket.on('error', () => {})
    socket.on('data', (chunk) => {
      const parts = (rest + chunk.toString()).split('\r\n')
      rest = parts.pop() ?? ''
      for (const line of parts) {
        lines.push(line)
        if (inData) {
          if (line !== '.') continue
          inData = false
          setTimeout(() => socket.write('250 taken\r\n'), takesMs)
          continue
        }
        const refused = refuse(line)
        if (refused) socket.write(`${refused}\r\n`)
        else if (line === 'STARTTLS') socket.write('502 no encryption here\r\n')
        else if (line === 'DATA') {
          inData = true
          socket.write('354 go on\r\n')
        } else if (line.startsWith('EHLO')) socket.write('250-mail.test\r\n250 AUTH PLAIN\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  await new Promise<void>((ready) => server!.listen(0, '127.0.0.1', ready))
  return { lines, port: (server.address() as AddressInfo).port }
}

function transportTo(port: number, auth?: { user: string; pass: string }) {
  const log = vi.fn()
  const settings = { host: '127.0.0.1', port, from: 'AwaitStep <noreply@acme.test>' }
  const limits = { answerMs: 300, lateMs: 2_000, retryMs: 20 }
  return { log, ...createSmtpTransport({ ...settings, ...(auth && { auth }) }, log, limits) }
}

describe('smtpSettingsFromEnv', () => {
  const set = { SMTP_HOST: 'smtp.acme.test', SMTP_FROM: 'noreply@acme.test' }

  it('is off without a host, also when the variable is there and empty', () => {
    expect(smtpSettingsFromEnv({ SMTP_HOST: '', SMTP_FROM: 'a@acme.test' })).toBeNull()
  })

  it('reads a server with and without a sign-in', () => {
    const base = { host: 'smtp.acme.test', port: 587, from: 'noreply@acme.test' }
    expect(smtpSettingsFromEnv(set)).toEqual(base)
    expect(
      smtpSettingsFromEnv({ ...set, SMTP_PORT: '465', SMTP_USER: 'u', SMTP_PASSWORD: 'p' }),
    ).toEqual({ ...base, port: 465, auth: { user: 'u', pass: 'p' } })
  })

  it.each([
    'noreply@acme.test',
    'AwaitStep <noreply@acme.test>',
    '"Acme, Inc" <no-reply@acme.test>',
  ])('takes the sender %s', (from) =>
    expect(smtpSettingsFromEnv({ ...set, SMTP_FROM: from })?.from).toBe(from),
  )

  it.each([
    [{ SMTP_FROM: '' }, 'SMTP_FROM'],
    [{ SMTP_FROM: 'AwaitStep' }, 'SMTP_FROM'],
    [{ SMTP_FROM: '"AwaitStep <noreply@acme.test>"' }, 'SMTP_FROM'],
    [{ SMTP_FROM: 'Acme, Inc <noreply@acme.test>' }, 'SMTP_FROM'],
    [{ SMTP_HOST: 'smtp.acme.test:587' }, 'SMTP_PORT'],
    [{ SMTP_HOST: 'smtp://smtp.acme.test' }, 'SMTP_HOST'],
    [{ SMTP_PORT: 'smtp' }, 'SMTP_PORT'],
    [{ SMTP_USER: 'u' }, 'SMTP_PASSWORD'],
    [{ SMTP_PASSWORD: 'p' }, 'SMTP_USER'],
  ])('refuses half a setup at start: %o', (change, named) => {
    expect(() => smtpSettingsFromEnv({ ...set, ...change })).toThrow(named)
  })

  it('does not repeat a password pasted into the host', () => {
    const host = 'ama:made-up@smtp.acme.test'
    expect(() => smtpSettingsFromEnv({ ...set, SMTP_HOST: host })).toThrow(/^(?!.*made-up)/)
  })
})

describe('createSmtpTransport', () => {
  it('never sends the password over a connection without encryption', async () => {
    const { lines, port } = await mailServer()
    const { send } = transportTo(port, { user: 'ama', pass: 'made-up' })
    await expect(send('kofi@acme.test', mail)).rejects.toThrow('The mail server')
    expect(lines.some((line) => /^(AUTH|MAIL)/.test(line))).toBe(false)
  })

  it('sends one email to several people without showing who else gets it', async () => {
    const { lines, port } = await mailServer()
    const { sendEach } = transportTo(port)
    const to = ['ama@acme.test', 'kofi@acme.test']
    expect(await sendEach(to, mail, { idempotencyKey: 'alert-1:channel-1' })).toBe('sent')
    expect(lines.filter((line) => line.startsWith('RCPT'))).toHaveLength(2)
    const written = lines.slice(lines.indexOf('DATA')).join('\n')
    expect(written).toContain(mail.subject)
    expect(written).not.toMatch(/ama@|kofi@/)
  })

  it.each([
    ['550 no such address', 'refused'],
    ['451 try again later', 'unavailable'],
  ])('tells a final refusal from one that may pass: %s', async (answer, outcome) => {
    const { port } = await mailServer((line) => (line.startsWith('RCPT') ? answer : undefined))
    const { sendEach, log } = transportTo(port)
    expect(await sendEach(['ama@acme.test'], mail, { idempotencyKey: 'k' })).toBe(outcome)
    expect(log).toHaveBeenCalledWith(expect.stringContaining(answer.slice(4)))
  })

  it('counts a text the server is slow to take as sent, so an alert is not sent again', async () => {
    const { lines, port } = await mailServer(undefined, 600)
    const { sendEach } = transportTo(port)
    expect(await sendEach(['ama@acme.test'], mail, { idempotencyKey: 'k' })).toBe('sent')
    expect(lines.filter((line) => line === 'DATA')).toHaveLength(1)
  })

  it('stops an email the server never asked for, so it can be sent again', async () => {
    const { lines, port } = await mailServer((line) => (line.startsWith('MAIL') ? ' ' : undefined))
    const { sendEach } = transportTo(port)
    expect(await sendEach(['ama@acme.test'], mail, { idempotencyKey: 'k' })).toBe('unavailable')
    expect(lines).not.toContain('DATA')
  })

  it('tries again when the server turns an email down for now', async () => {
    let refused = 0
    const { lines, port } = await mailServer((line) =>
      line.startsWith('MAIL') && refused++ < 2 ? '421 too many connections' : undefined,
    )
    await transportTo(port).send('kofi@acme.test', mail)
    expect(lines.filter((line) => line === 'DATA')).toHaveLength(1)
  })

  it('answers the request in time and sends the rest of many invites after it', async () => {
    const { lines, port } = await mailServer(undefined, 200)
    const { send } = transportTo(port)
    const onLate = vi.fn()
    const started = Date.now()
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => send(`u${i}@acme.test`, mail, { onLate })),
    )
    expect(Date.now() - started).toBeLessThan(600)
    await vi.waitFor(() => expect(lines.filter((line) => line === '.')).toHaveLength(8), 2_000)
    expect(onLate).not.toHaveBeenCalled()
  })
})
