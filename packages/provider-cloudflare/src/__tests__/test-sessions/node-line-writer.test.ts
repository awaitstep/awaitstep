import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { lineWriter } from '../../test-sessions/node-runner.js'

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

describe('lineWriter', () => {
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
