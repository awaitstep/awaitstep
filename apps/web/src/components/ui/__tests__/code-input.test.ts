import { describe, expect, it } from 'vitest'
import { codeDigits } from '../code-input'

describe('codeDigits', () => {
  it.each([
    ['492713', '492713'],
    ['492 713', '492713'],
    ['Your code is 492-713.', '492713'],
    ['4927139', '492713'],
    ['abc', ''],
  ])('%s keeps %s', (typed, kept) => {
    expect(codeDigits(typed, 6)).toBe(kept)
  })
})
