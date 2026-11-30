import { CircleHelp } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import {
  accountMenuLinks,
  auditNotices,
  extensionRefusals,
  framedAccountPage,
  inviteOnly,
  signInChallengeId,
  signInChallengeOf,
  resolveAccountPage,
} from '../account-pages'
import { mayCreateOrg, secondStepRequired, setupNeededBy } from '../sessions'
import type { WebExtension } from '../types'

const Page = () => null
const Notice = () => null

const ext: WebExtension = {
  id: 'inst',
  accountPages: [
    { path: '', title: 'Inst', component: Page },
    { path: 'owners', title: 'Inst', component: Page },
  ],
  signIn: (info) => ({ inviteOnly: (info as { invited?: boolean } | undefined)?.invited === true }),
  slots: {
    'account.menu': [
      { path: '', label: 'Inst', icon: CircleHelp, shown: (s) => s?.data === 'owner' },
      { path: 'owners', label: 'Always', icon: CircleHelp },
    ],
    'auth.refusals': { signups_off: 'No sign-ups here.' },
    'audit.notice': Notice,
    'welcome.setup': Page,
  },
}

describe('resolveAccountPage', () => {
  it.each([
    ['inst', ''],
    ['inst/owners', 'owners'],
    ['inst/owners/', 'owners'],
  ])('finds %s', (splat, path) => {
    expect(resolveAccountPage([ext], splat)?.page.path).toBe(path)
  })

  it.each(['inst/nope', 'other', 'inst/../owners', 'inst/owners/x', undefined])(
    'finds no page for %s',
    (splat) => {
      expect(resolveAccountPage([ext], splat)).toBeNull()
    },
  )

  it('names the page for the frame, or nothing when there is none', () => {
    expect(framedAccountPage(resolveAccountPage([ext], 'inst'))).toEqual({
      key: 'ext:inst/',
      title: 'Inst',
    })
    expect(framedAccountPage(null)).toBeUndefined()
  })
})

describe('accountMenuLinks', () => {
  it('shows a link only where its own session says so', () => {
    expect(accountMenuLinks([ext], {}).map((l) => l.href)).toEqual(['/ext/inst/owners'])
    expect(accountMenuLinks([ext], { inst: { data: 'owner' } }).map((l) => l.href)).toEqual([
      '/ext/inst',
      '/ext/inst/owners',
    ])
  })
})

describe('the sign-in and audit slots', () => {
  it('gathers refusal words, notices and the invite-only answer', () => {
    expect(extensionRefusals([ext, { id: 'none' }])).toEqual({ signups_off: 'No sign-ups here.' })
    expect(auditNotices([ext])).toEqual([{ id: 'inst', Notice }])
    expect(inviteOnly([ext], { inst: { invited: true } })).toBe(true)
    expect(inviteOnly([ext], {})).toBe(false)
    const throwing: WebExtension = {
      id: 'bad',
      signIn: () => {
        throw new Error('x')
      },
    }
    expect(inviteOnly([throwing], {})).toBe(false)
  })
})

describe('the sign-in page’s challenge', () => {
  const Challenge = () => null
  const Other = () => null
  const plain: WebExtension = { id: 'plain' }
  const asks: WebExtension = { id: 'asks', slots: { 'auth.challenge': Challenge } }
  const alsoAsks: WebExtension = { id: 'also', slots: { 'auth.challenge': Other } }

  it('is the first enabled extension’s that draws one, by id', () => {
    expect(signInChallengeId([plain, asks, alsoAsks])).toBe('asks')
    expect(signInChallengeOf([plain, asks, alsoAsks], 'asks')).toBe(Challenge)
  })

  it('is none where no enabled extension draws one', () => {
    // An installed extension the instance does not list is not among the enabled.
    expect(signInChallengeId([plain])).toBeNull()
    expect(signInChallengeOf([plain, asks], null)).toBeUndefined()
  })

  it('is none for an id no installed extension has, or one that draws nothing', () => {
    expect(signInChallengeOf([plain, asks], 'gone')).toBeUndefined()
    expect(signInChallengeOf([plain, asks], 'plain')).toBeUndefined()
  })
})

describe('the extensions’ sessions', () => {
  it('requires a second step when any asks, and allows orgs only when none refuses', () => {
    expect(secondStepRequired({ a: {}, b: { secondStepRequired: true } })).toBe(true)
    expect(secondStepRequired(undefined)).toBe(false)
    expect(mayCreateOrg({ a: { mayCreateOrg: true }, b: {} })).toBe(true)
    expect(mayCreateOrg({ a: { mayCreateOrg: false } })).toBe(false)
  })

  it('asks for setup only from an extension that draws a setup screen', () => {
    expect(setupNeededBy([ext], { inst: { setupNeeded: true } })).toBe(ext)
    expect(setupNeededBy([{ id: 'inst' }], { inst: { setupNeeded: true } })).toBeUndefined()
    expect(setupNeededBy([ext], {})).toBeUndefined()
  })
})
