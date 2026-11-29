import { describe, expect, it } from 'vitest'
import {
  afterWelcome,
  parseStep,
  validateWelcomeSearch,
  welcomeGate,
  afterAccountSteps,
  welcomeScreen,
} from '../onboarding-steps'

const at = (href: string) => ({ pathname: href.split(/[?#]/)[0]!, href })

describe('welcomeGate', () => {
  it.each([
    [
      'a new account heading to a page',
      null,
      '/acme/projects?tab=1',
      { next: '/acme/projects?tab=1' },
    ],
    ['a new account heading to /dashboard', undefined, '/dashboard', {}],
    [
      'a new account opening a dialog on /dashboard',
      null,
      '/dashboard?new=org',
      { next: '/dashboard?new=org' },
    ],
    [
      'a new account in an org whose slug starts like the page',
      null,
      '/welcome-org/projects',
      { next: '/welcome-org/projects' },
    ],
    ['a new account already on /welcome', null, '/welcome?step=invitations', null],
    ['a new account on /welcome in another case', null, '/Welcome', null],
    ['an account that has been through it', '2026-11-29T10:00:00.000Z', '/acme/projects', null],
  ])('%s', (_case, onboardedAt, href, expected) => {
    expect(welcomeGate({ onboardedAt }, at(href))).toEqual(expected)
  })
})

describe('where the screens lead', () => {
  it.each([
    ['/acme/projects', '/acme/projects'],
    [undefined, '/dashboard'],
    ['https://evil.example', '/dashboard'],
    ['//evil.example', '/dashboard'],
    ['/welcome?step=you', '/dashboard'],
    ['/welcome', '/dashboard'],
    ['/WELCOME', '/dashboard'],
  ])('after %s comes %s', (next, expected) => {
    expect(afterWelcome(next)).toBe(expected)
  })
})

describe('/welcome search', () => {
  it('reads an unknown step as the first', () => {
    expect(parseStep('team')).toBe('you')
    expect(parseStep('security')).toBe('security')
    expect(parseStep('invitations')).toBe('invitations')
  })

  it('keeps its own params only, and no unsafe next', () => {
    expect(validateWelcomeSearch({ step: 'invitations', next: '/a', other: 1 })).toEqual({
      step: 'invitations',
      next: '/a',
    })
    expect(validateWelcomeSearch({ step: 'nope', next: 'https://evil.example' })).toEqual({
      step: undefined,
      next: undefined,
    })
  })
})

describe('the screen /welcome shows', () => {
  const NEW = { onboardedAt: null, name: 'Ama Mensah' }
  const NAMELESS = { onboardedAt: null, name: ' ' }
  const DONE = { onboardedAt: '2026-11-29T10:00:00.000Z', name: 'Ama Mensah' }

  it.each([
    ['a new account starts with its name', NEW, 'you', 'you'],
    ['a named new account can be on Security', NEW, 'security', 'security'],
    ['Security waits for a name', NAMELESS, 'security', 'you'],
    ['invitations wait until Security is left', NEW, 'invitations', 'you'],
    ['an account that is through sees its invitations', DONE, 'invitations', 'invitations'],
    ['an account that is through has no Security step here', DONE, 'security', 'leave'],
    ['an account that is through has no name step', DONE, 'you', 'leave'],
  ] as const)('%s', (_, user, step, screen) => {
    expect(welcomeScreen(user, step)).toBe(screen)
  })
})

describe('what the install asks for (self-hosted Instance settings)', () => {
  const done = { onboardedAt: '2026-11-01T00:00:00.000Z', name: 'Ama' }
  const at = (href: string) => ({ pathname: href.split('?')[0]!, href })

  it.each([
    [
      'a second step is required',
      { secondStep: true },
      '/acme',
      { step: 'security', next: '/acme' },
    ],
    [
      'the owner has not set the install up',
      { instanceSetup: true },
      '/dashboard',
      { step: 'instance' },
    ],
    [
      'both: the second step comes first',
      { secondStep: true, instanceSetup: true },
      '/dashboard',
      { step: 'security' },
    ],
    ['nothing', {}, '/acme', null],
  ])('sends a finished account to /welcome when %s', (_name, needs, href, expected) => {
    expect(welcomeGate(done, at(href), needs)).toEqual(expected)
  })

  it('still starts a new account at its own first screen', () => {
    expect(welcomeGate({ onboardedAt: null }, at('/dashboard'), { instanceSetup: true })).toEqual(
      {},
    )
  })

  it.each([
    ['instance', { instanceSetup: true }, 'instance'],
    ['instance', {}, 'leave'],
    ['you', { instanceSetup: true }, 'leave'],
    ['invitations', { secondStep: true }, 'security'],
    ['instance', { secondStep: true, instanceSetup: true }, 'security'],
  ] as const)('shows %s with %j as %s', (step, needs, screen) => {
    expect(welcomeScreen(done, step, needs)).toBe(screen)
  })

  it('goes on to the instance setup only while it is still to do', () => {
    expect(afterAccountSteps('/acme', { instanceSetup: true })).toBe(
      '/welcome?step=instance&next=%2Facme',
    )
    expect(afterAccountSteps(undefined, { instanceSetup: true })).toBe('/welcome?step=instance')
    expect(afterAccountSteps('/acme', {})).toBe('/acme')
  })
})
