import { beforeEach, describe, expect, it, vi } from 'vitest'
import neon from '../../../nodes/neon/1.0.0/template.js'
import turso from '../../../nodes/turso/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = (template: unknown, env: Record<string, string>) => (config: Record<string, unknown>) =>
  (template as Template)({ config, env })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Neon', () => {
  const url =
    'postgresql://app:s3cretpassw0rd@ep-cool-123.us-east-2.aws.neon.tech/main?sslmode=require'
  const ask = run(neon, { NEON_DATABASE_URL: url })

  it('sends the statement and its values the way Neon’s driver does, and reads the rows back', async () => {
    const fetchMock = mockFetch({
      command: 'SELECT',
      rowCount: 2,
      fields: [
        { name: 'id', dataTypeID: 23 },
        { name: 'total', dataTypeID: 20 },
        { name: 'active', dataTypeID: 16 },
        { name: 'profile', dataTypeID: 3802 },
        { name: 'price', dataTypeID: 1700 },
        { name: 'note', dataTypeID: 25 },
        { name: 'ratio', dataTypeID: 701 },
      ],
      rows: [
        ['1', '42', 't', '{"plan":"pro"}', '9.99', null, '0.5'],
        ['2', '9007199254740993', 'f', 'null', '0.10', 'hi', 'NaN'],
      ],
    })
    const output = await ask({
      action: 'Run Query',
      query: 'select * from users where id = $1 and tags = $2 and ok = $3',
      params: [7, ['a', 'b"c', null, [1, 2]], true, null, { plan: 'pro' }],
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.us-east-2.aws.neon.tech/sql')
    expect(request.method).toBe('POST')
    expect(request.headers).toMatchObject({
      'Neon-Connection-String': url,
      'Neon-Raw-Text-Output': 'true',
      'Neon-Array-Mode': 'true',
    })
    expect(request.body).toEqual({
      query: 'select * from users where id = $1 and tags = $2 and ok = $3',
      // A list goes as a Postgres array, each entry quoted; an object goes as JSON.
      params: ['7', '{"a","b\\"c",NULL,{"1","2"}}', 'true', null, '{"plan":"pro"}'],
    })
    expect(output).toEqual({
      rows: [
        {
          id: 1,
          total: 42,
          active: true,
          profile: { plan: 'pro' },
          price: '9.99',
          note: null,
          ratio: 0.5,
        },
        // A whole number too large to hold exactly stays text.
        {
          id: 2,
          total: '9007199254740993',
          active: false,
          profile: null,
          price: '0.10',
          note: 'hi',
          ratio: 'NaN',
        },
      ],
      count: 2,
      rowsAffected: 2,
      columns: ['id', 'total', 'active', 'profile', 'price', 'note', 'ratio'],
    })
  })

  it.each([
    'postgresql://app:s3cretpassw0rd@db.example.com/main',
    'postgresql://app:s3cretpassw0rd@ep-cool.neon.tech.example.com/main',
    'https://app:s3cretpassw0rd@ep-cool-123.us-east-2.aws.neon.tech/main',
    'postgresql://ep-cool-123.us-east-2.aws.neon.tech/main',
    'postgresql://app:s3cretpassw0rd@db.example.com\\@ep-cool.neon.tech/main',
    'postgresql://app:s3cretpassw0rd@ep-cool.neon.tech@db.example.com/main',
    'postgresql://app:s3cretpassw0rd@ep-cool.neon.tech./main',
    'postgresql://app:s3cretpassw0rd@db.example.com%2F.neon.tech/main',
    'postgresql://app:s3cretpassw0rd@db.example.com#.neon.tech/main',
    'postgresql://app:s3cretpassw0rd@db.example.com?.neon.tech/main',
  ])('refuses the connection string %s: the password goes only to Neon', async (bad) => {
    const fetchMock = mockFetch({})
    const failure = await run(neon, { NEON_DATABASE_URL: bad })({
      action: 'Run Query',
      query: 'select 1',
    }).catch((error: Error) => error.message)
    expect(failure).toContain('NEON_DATABASE_URL must be')
    expect(failure).not.toContain('s3cretpassw0rd')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('takes the password out of an error that repeats it', async () => {
    mockFetch({ message: 'password authentication failed for s3cretpassw0rd' }, 400)
    const failure = await ask({ action: 'Run Query', query: 'select 1' }).catch(
      (error: Error) => error.message,
    )
    expect(failure).toBe('Neon API error (400): password authentication failed for [redacted]')
  })

  it('refuses values that are not a list, before anything is sent', async () => {
    const fetchMock = mockFetch({})
    await expect(
      ask({ action: 'Run Query', query: 'select $1', params: '{"id":1}' }),
    ).rejects.toThrow('Parameters must be a list')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses rows that would not fit in a step', async () => {
    mockFetch({ fields: [{ name: 'body', dataTypeID: 25 }], rows: [['x'.repeat(950_000)]] })
    await expect(ask({ action: 'Run Query', query: 'select body from pages' })).rejects.toThrow(
      'Neon: the answer is too large for one step',
    )
  })
})

describe('Turso', () => {
  const env = {
    TURSO_AUTH_TOKEN: 'turso-auth-token',
    TURSO_DATABASE_URL: 'libsql://app-acme.turso.io',
  }
  const ask = run(turso, env)
  const ok = (result: unknown) => ({
    baton: null,
    results: [
      { type: 'ok', response: { type: 'execute', result } },
      { type: 'ok', response: { type: 'close' } },
    ],
  })

  it('sends the statement with typed values and reads the rows back', async () => {
    const fetchMock = mockFetch(
      ok({
        cols: [
          { name: 'id' },
          { name: 'name' },
          { name: 'score' },
          { name: 'big' },
          { name: 'gone' },
          { name: 'file' },
        ],
        rows: [
          [
            { type: 'integer', value: '1' },
            { type: 'text', value: 'Ada' },
            { type: 'float', value: 1.5 },
            { type: 'integer', value: '9007199254740993' },
            { type: 'null' },
            { type: 'blob', base64: 'aGk=' },
          ],
        ],
        affected_row_count: 0,
        last_insert_rowid: null,
      }),
    )
    const output = await ask({
      action: 'Run Query',
      query:
        'select * from users where id = ? and score > ? and name = ? and ok = ? and meta = ? and x is ?',
      params: '[1, 1.5, "Ada", true, {"a":1}, null]',
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://app-acme.turso.io/v2/pipeline')
    expect(request.headers.Authorization).toBe('Bearer turso-auth-token')
    expect(request.body).toEqual({
      requests: [
        {
          type: 'execute',
          stmt: {
            sql: 'select * from users where id = ? and score > ? and name = ? and ok = ? and meta = ? and x is ?',
            args: [
              { type: 'integer', value: '1' },
              { type: 'float', value: 1.5 },
              { type: 'text', value: 'Ada' },
              { type: 'integer', value: '1' },
              { type: 'text', value: '{"a":1}' },
              { type: 'null' },
            ],
          },
        },
        { type: 'close' },
      ],
    })
    expect(output).toEqual({
      rows: [{ id: 1, name: 'Ada', score: 1.5, big: '9007199254740993', gone: null, file: 'aGk=' }],
      count: 1,
      rowsAffected: 0,
      columns: ['id', 'name', 'score', 'big', 'gone', 'file'],
      lastInsertId: null,
    })
  })

  it('sends an object of values by name, and reports an insert', async () => {
    const fetchMock = mockFetch(
      ok({ cols: [], rows: [], affected_row_count: 1, last_insert_rowid: '12' }),
    )
    const output = await ask({
      action: 'Run Query',
      query: 'insert into t (a) values (:a)',
      params: { a: 'x' },
    })
    expect(sent(fetchMock).body).toMatchObject({
      requests: [
        {
          stmt: {
            sql: 'insert into t (a) values (:a)',
            named_args: [{ name: 'a', value: { type: 'text', value: 'x' } }],
          },
        },
        { type: 'close' },
      ],
    })
    expect(output).toMatchObject({ rows: [], count: 0, rowsAffected: 1, lastInsertId: '12' })
  })

  it('fails the step when the statement fails, in the database’s words', async () => {
    mockFetch({
      results: [
        { type: 'error', error: { message: 'no such table: users', code: 'SQLITE_ERROR' } },
      ],
    })
    await expect(ask({ action: 'Run Query', query: 'select * from users' })).rejects.toThrow(
      'Turso: the statement failed: no such table: users',
    )
  })

  it.each([
    'https://app-acme.turso.io.example.com',
    'http://app-acme.turso.io',
    'libsql://user:pass@app-acme.turso.io',
    'not an address',
  ])('refuses the database address %s: the token goes only to Turso', async (address) => {
    const fetchMock = mockFetch({})
    await expect(
      run(turso, { ...env, TURSO_DATABASE_URL: address })({
        action: 'Run Query',
        query: 'select 1',
      }),
    ).rejects.toThrow('TURSO_DATABASE_URL must be')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
