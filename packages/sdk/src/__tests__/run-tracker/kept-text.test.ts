import v8 from 'node:v8'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  cutText,
  ERROR_MESSAGE_CHARS,
  errorInfo,
  OUTPUT_CHARS,
  STEP_NAME_CHARS,
  stepName,
  valueText,
} from '../../index.js'

// Where one Worker journals every tenant's runs, what the journal keeps of a text is kept in memory all of
// them share. A cut made with `slice` still points into the text it came from, so a 512-character name cut
// from ten megabytes kept ten megabytes.

v8.setFlagsFromString('--expose-gc')
const collect = vm.runInNewContext('gc') as () => void
const used = () => {
  collect()
  return v8.getHeapStatistics().used_heap_size
}

const MB = 1024 * 1024
const TEXTS = 12
const EACH = 8 * MB
/** A long text no other has the same start of. */
const long = (i: number) => String(i).padStart(8, '0') + 'x'.repeat(EACH - 8)

describe('what is kept of a long text', () => {
  it.each<[string, (text: string) => unknown, number]>([
    ['a step’s name', (text) => stepName(text), STEP_NAME_CHARS],
    ['an error’s message', (text) => errorInfo(new Error(text)).message, ERROR_MESSAGE_CHARS],
    ['an output', (text) => valueText({ said: text }, OUTPUT_CHARS), OUTPUT_CHARS],
    ['any text cut', (text) => cutText(text, 100), 100],
  ])('keeps %s at its length, and none of the rest in memory', (_, keep, length) => {
    const before = used()
    const kept: unknown[] = []
    for (let i = 0; i < TEXTS; i++) kept.push(keep(long(i)))
    const held = used() - before
    expect(kept.map((text) => (text as string).length)).toEqual(Array(TEXTS).fill(length))
    // The texts they were cut from are 96 MB together.
    expect(held).toBeLessThan(16 * MB)
  })

  it('leaves a text within the limit as it is, and a cut the same characters', () => {
    expect(cutText('short', 10)).toBe('short')
    // A cut that falls inside a pair is still the same characters.
    expect(cutText('ab😀', 3)).toBe('ab\ud83d')
    expect(cutText('a"\\\n\0b', 5)).toBe('a"\\\n\0')
  })
})
