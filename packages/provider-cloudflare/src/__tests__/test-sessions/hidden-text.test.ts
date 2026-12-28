import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import {
  hiddenDatabases,
  hide,
  OUTPUT_FILTER_PATH,
  outputFilterSource,
} from '../../test-sessions/hidden-text.js'

const DATABASE = 'postgres://app:p%40ss-7731-x@db.example.com:5432/shop'
const hidden = hiddenDatabases({ HYPERDRIVE: DATABASE })

describe('what a session’s output leaves out of its test databases', () => {
  it.each([
    ['the address', `connecting to ${DATABASE} now`, 'connecting to [secret] now'],
    ['the password, raw', 'got p@ss-7731-x', 'got [secret]'],
    ['the password, encoded', 'got p%40ss-7731-x', 'got [secret]'],
    ['the host', 'failed to connect; host = DB.example.com', 'failed to connect; host = [secret]'],
  ])('hides %s', (_, line, shown) => {
    expect(hide(line, hidden)).toBe(shown)
  })

  it('hides a one-word host where it is a host, and leaves the word alone elsewhere', () => {
    const words = hiddenDatabases({ A: 'postgres://app:pw-7731@postgres:5432/shop' })
    expect(hide('host = postgres, at postgres:5432', words)).toBe(
      'host = [secret], at [secret]:5432',
    )
    expect(hide('Loaded the postgres driver', words)).toBe('Loaded the postgres driver')
  })

  it('leaves this machine’s own name and a short password alone', () => {
    const words = hiddenDatabases({ A: 'postgres://app:true@localhost:5432/shop' })
    expect(hide('Ready on http://localhost:8800, ok: true', words)).toBe(
      'Ready on http://localhost:8800, ok: true',
    )
  })
})

describe('outputFilterSource', () => {
  it('passes a worker’s output on without them, its marker lines whole, and ends as it ends', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'awaitstep-output-'))
    try {
      await writeFile(join(dir, OUTPUT_FILTER_PATH), outputFilterSource(hidden, ['MARK:']))
      const worker = `console.log("host = db.example.com");
        console.log('MARK:{"host":"db.example.com"}');
        console.error("é p@ss-7731-x");
        process.stdout.write("last db.example.com");
        process.exitCode = 3`
      const run = await promisify(execFile)(process.execPath, [
        join(dir, OUTPUT_FILTER_PATH),
        process.execPath,
        '-e',
        worker,
      ]).catch((err: { code: number; stdout: string; stderr: string }) => err)
      expect(run).toMatchObject({
        code: 3,
        stdout: 'host = [secret]\nMARK:{"host":"db.example.com"}\nlast [secret]\n',
        stderr: 'é [secret]\n',
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
