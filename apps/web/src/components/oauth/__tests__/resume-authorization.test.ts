import { describe, expect, it } from 'vitest'
import { resumeAuthorization } from '../resume-authorization'

const ISSUED = 1_800_000_000_000
const BEFORE = ISSUED - 60_000
const AFTER = ISSUED + 60_000
const signed = (extra: string) => `client_id=c&state=s&${extra}&sig=x&exp=1&ba_iat=${ISSUED}`

describe('resumeAuthorization', () => {
  it('sends someone signed out to sign in', () => {
    expect(resumeAuthorization(signed('prompt=consent'), null)).toEqual({ kind: 'sign-in' })
  })

  it.each([
    ['nothing fresh asked', 'prompt=consent', BEFORE, 'client_id=c&state=s&prompt=consent'],
    [
      'a sign-in made after the request',
      'prompt=login+consent',
      AFTER,
      'client_id=c&state=s&prompt=consent',
    ],
    ['a new account made after the request', 'prompt=create', AFTER, 'client_id=c&state=s'],
    ['a recent sign-in, made after the request', 'max_age=0', AFTER, 'client_id=c&state=s'],
  ])(
    'starts the authorization again for %s, without its own signature',
    (_case, extra, at, query) => {
      expect(resumeAuthorization(signed(extra), at)).toEqual({ kind: 'authorize', query })
    },
  )

  it.each([
    ['prompt=login', `client_id=c&prompt=login&sig=x&ba_iat=${ISSUED}`],
    ['max_age', `client_id=c&max_age=300&sig=x&ba_iat=${ISSUED}`],
    ['no issue time', 'client_id=c&prompt=login&sig=x'],
  ])('asks a person signed in before the request to sign in again (%s)', (_case, search) => {
    expect(resumeAuthorization(search, BEFORE)).toEqual({ kind: 'sign-in-again' })
  })
})
