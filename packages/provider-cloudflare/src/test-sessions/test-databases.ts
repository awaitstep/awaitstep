import type { TestDatabaseSupport } from '@awaitstep/codegen'
import type { WorkflowIR } from '@awaitstep/ir'
import { detectBindings } from '../codegen/bindings.js'

const BAD_ADDRESS =
  'Use a Postgres or MySQL address, like postgres://user:password@host:5432/database. Special characters in the password must be URL-encoded.'
const BAD_ENCODING =
  'Special characters in the user, password and database name must be URL-encoded: a % is written %25.'

/** The schemes Hyperdrive has a local stand-in for, as `wrangler dev` takes them. */
const SCHEMES = new Set(['postgres:', 'postgresql:', 'mysql:'])

/**
 * Hyperdrive in a test session: `wrangler dev` has no Hyperdrive, so each
 * binding needs a connection string of its own to connect to directly, and
 * without one it refuses to start at all.
 */
export const hyperdriveTestDatabases: TestDatabaseSupport = {
  kinds: ['hyperdrive'],
  needed(ir) {
    return detectBindings(ir as WorkflowIR)
      .filter((binding) => binding.type === 'hyperdrive')
      .map(({ name, type }) => ({ name, kind: type }))
  },
  problem: connectionProblem,
}

/** What `wrangler dev` would refuse to start on, said before it is saved. Never repeats the value: it holds a password. */
function connectionProblem(connection: string): string | null {
  const url = URL.canParse(connection) ? new URL(connection) : null
  if (!url || !SCHEMES.has(url.protocol)) {
    return BAD_ADDRESS
  }
  if (![url.username, url.password, url.pathname].every(decodes)) return BAD_ENCODING
  if (!url.hostname) return 'The address has no host.'
  if (!url.username) return 'The address has no user name.'
  if (!url.password) return 'The address has no password.'
  if (url.pathname.length < 2) return 'The address has no database name after the host.'
  return optionProblem(url)
}

/** What `wrangler dev` reads as encryption, per kind of database: any other value starts it without, unsaid. */
const POSTGRES_ENCRYPTION = ['disable', 'prefer', 'require', 'verify-ca', 'verify-full']
const MYSQL_ENCRYPTION = [
  ...['disabled', 'false', '0', 'preferred', 'required', 'true', '1'],
  ...['verify_ca', 'verify_identity'],
]

/** Options `wrangler dev` passes over, which hosts put in the addresses they hand out. */
const PASSED_OVER = new Set([
  'application_name',
  'channel_binding',
  'connect_timeout',
  'connection_limit',
  'pgbouncer',
  'pool_timeout',
])

/**
 * Only known options pass: `sslrootcert` names a file, which wrangler would
 * open on the machine it runs on, and tell the workflow's code how that went.
 */
function optionProblem(url: URL): string | null {
  const mysql = url.protocol === 'mysql:'
  const names = mysql ? ['ssl-mode', 'ssl', 'sslmode'] : ['sslmode']
  const values = mysql ? MYSQL_ENCRYPTION : POSTGRES_ENCRYPTION
  for (const [given, value] of url.searchParams) {
    const name = given.toLowerCase()
    if (names.includes(name)) {
      if (values.includes(value.toLowerCase())) continue
      return mysql
        ? 'Use ssl-mode with DISABLED, PREFERRED, REQUIRED, VERIFY_CA or VERIFY_IDENTITY.'
        : 'Use sslmode with disable, prefer, require, verify-ca or verify-full.'
    }
    if (name === 'sslrootcert') {
      return 'A certificate file (sslrootcert) can’t be used here. Remove it from the address.'
    }
    if (!PASSED_OVER.has(name)) {
      return `Test sessions can’t use one of the options after the ?. For an encrypted connection, use ${mysql ? 'ssl-mode=REQUIRED' : 'sslmode=require'} and remove the others.`
    }
  }
  return null
}

/** `wrangler dev` decodes each part, and stops on a `%` that starts no code. */
function decodes(part: string): boolean {
  try {
    decodeURIComponent(part)
    return true
  } catch {
    return false
  }
}
