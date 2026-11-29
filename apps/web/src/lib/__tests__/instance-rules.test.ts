import { describe, expect, it } from 'vitest'
import { isInstanceOwner, mayCreateOrg } from '../instance-rules'

const owner = { instanceOwner: true }
const member = { instanceOwner: false }

describe('isInstanceOwner', () => {
  it('needs both the install to have instance settings and the account to own it', () => {
    expect(isInstanceOwner({}, owner)).toBe(true)
    expect(isInstanceOwner({}, member)).toBe(false)
    // A hosted service has no rules: nobody sees Instance settings there.
    expect(isInstanceOwner(undefined, owner)).toBe(false)
    expect(isInstanceOwner({}, null)).toBe(false)
  })
})

describe('mayCreateOrg', () => {
  it.each([
    [undefined, member, true],
    [{ orgCreation: 'anyone' } as const, member, true],
    [{ orgCreation: 'owners' } as const, member, false],
    [{ orgCreation: 'owners' } as const, owner, true],
    [{ orgCreation: 'owners' } as const, null, false],
  ])('%j for %j is %s', (rules, user, expected) => {
    expect(mayCreateOrg(rules, user)).toBe(expected)
  })
})
