import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AuthErrorPage } from '../auth-error-page'

const shownCode = (error: unknown) =>
  /<code[^>]*>([^<]*)<\/code>/.exec(
    renderToStaticMarkup(<AuthErrorPage error={error} signedIn={false} />),
  )?.[1]

// Anyone can write a link to the page, and the router hands on whatever type it reads in it.
describe('the code of a failed sign-in', () => {
  it.each([
    ['a code as it is', 'server_error', 'server_error'],
    ['a sentence without its spaces', 'Call us now', 'Callusnow'],
    ['none of a sentence in another script', 'Позвоните нам', 'UNKNOWN'],
    ['none for an object', { a: 1 }, 'UNKNOWN'],
    ['none for null', null, 'UNKNOWN'],
    ['none for an empty value', '', 'UNKNOWN'],
    ['none where the link has none', undefined, 'UNKNOWN'],
  ])('shows %s', (_, error, shown) => {
    expect(shownCode(error)).toBe(shown)
  })
})
