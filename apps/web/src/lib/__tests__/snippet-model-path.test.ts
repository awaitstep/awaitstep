import { describe, expect, it } from 'vitest'
import { snippetModelPath } from '../monaco/setup'

// Monaco's TypeScript worker reads a model's kind from its extension, and with
// allowJs on an extensionless model is JavaScript: step code using `as` or a
// type annotation then shows an error, and that error holds back the save.
describe('the model an editor without a file gets', () => {
  it.each([
    ['typescript', /\.ts$/],
    ['javascript', /\.js$/],
    ['json', /\.json$/],
  ])('carries the %s extension', (language, extension) => {
    expect(snippetModelPath(':r1:', language)).toMatch(extension)
  })

  it('is its own model for each editor', () => {
    expect(snippetModelPath(':r1:', 'typescript')).not.toBe(snippetModelPath(':r2:', 'typescript'))
  })
})
