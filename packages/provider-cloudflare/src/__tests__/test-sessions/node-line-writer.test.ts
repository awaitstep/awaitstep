import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { lineWriter, sessionLines } from '../../test-sessions/node-runner.js'
import { scheduleMarker, UNREADABLE_SCHEDULE_REPORT } from '../../test-sessions/schedule-records.js'
import { stepMarker } from '../../test-sessions/step-records.js'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'awaitstep-line-writer-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function written(path: string): Promise<string[]> {
  // The append is fire-and-forget: give it a moment to land.
  await new Promise((resolve) => setTimeout(resolve, 50))
  const content = await readFile(path, 'utf-8').catch(() => '')
  return content
    .split('\n')
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { text: string }).text)
}

describe('sessionLines', () => {
  it('shows a schedule report as its block, records a step line, and keeps the rest', () => {
    const markers = { steps: stepMarker('s'.repeat(32)), schedules: scheduleMarker('s'.repeat(32)) }
    const written: unknown[] = []
    const lines = sessionLines(markers, { write: (event) => written.push(event) })
    expect(
      lines(`${markers.schedules}{"schedule":"UTC 0 9 * * *","ok":true,"output":"1"}`),
    ).toEqual({
      stream: 'stdout',
      text: 'Schedule UTC 0 9 * * *\n1',
    })
    // A broken report never reaches Output as it came, the session's token with it.
    expect(lines(`${markers.schedules}{nope`)).toEqual(UNREADABLE_SCHEDULE_REPORT)
    // Another session's marker is just output.
    expect(lines(`${scheduleMarker('o'.repeat(32))}{"schedule":"x","ok":true}`)).toBe(false)
    expect(lines(`${markers.steps}{nope`)).toBe(true)
    expect(written).toEqual([])
    expect(lines('hello')).toBe(false)
  })
})

describe('lineWriter', () => {
  it('writes the entry a line is shown as, in place of the line', async () => {
    const path = join(dir, 'output.log')
    const write = lineWriter(path, 'stdout', (line) =>
      line.startsWith('REPORT ') ? { stream: 'stderr', text: 'Schedule X failed' } : false,
    )
    write('hello\nREPORT {}\n')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const entries = (await readFile(path, 'utf-8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { stream: string; text: string })
    expect(entries.map(({ stream, text }) => ({ stream, text }))).toEqual([
      { stream: 'stdout', text: 'hello' },
      { stream: 'stderr', text: 'Schedule X failed' },
    ])
  })

  it('hands step lines to the records whole, across chunks, and writes only the rest', async () => {
    const path = join(dir, 'output.log')
    const taken: string[] = []
    const write = lineWriter(path, 'stdout', (line) => {
      if (!line.startsWith('STEP ')) return false
      taken.push(line)
      return true
    })
    write('hello\nSTEP {"a":')
    write('1}\nbye\n')
    write('partial')
    expect(taken).toEqual(['STEP {"a":1}'])
    expect(await written(path)).toEqual(['hello', 'bye'])
  })

  it('writes lines in the order they came, however quickly they come', async () => {
    const path = join(dir, 'output.log')
    const write = lineWriter(path, 'stdout', () => false)
    const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`)
    for (const line of lines) write(`${line}\n`)
    // Every line lands in the end; what matters is the order they landed in.
    await vi.waitFor(async () => expect(await written(path)).toHaveLength(lines.length))
    expect(await written(path)).toEqual(lines)
  })

  it('shows output that never ends its line, rather than holding it all', async () => {
    const path = join(dir, 'output.log')
    const write = lineWriter(path, 'stdout', () => false)
    write('x'.repeat(70 * 1024))
    expect((await written(path)).map((text) => text.length)).toEqual([70 * 1024])
  })

  it('keeps a character whole when the stream decodes it', async () => {
    const path = join(dir, 'output.log')
    const write = lineWriter(path, 'stdout', () => false)
    // What `setEncoding('utf8')` hands over: strings, never half a character.
    write('caf')
    write('é\n')
    expect(await written(path)).toEqual(['café'])
  })
})
