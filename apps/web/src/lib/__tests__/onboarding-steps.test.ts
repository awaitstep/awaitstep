import { describe, expect, it } from 'vitest'
import { welcomeGate, welcomeScreen } from '../../components/onboarding/onboarding-steps'
import { leavePath } from '../../components/onboarding/invitation-answers'

const DONE = { onboardedAt: '2026-12-27T10:00:00.000Z' }
const at = (href: string) => ({ pathname: href.split('?')[0]!, href })

describe('welcomeScreen', () => {
  it.each([
    [
      'a required second step before anything else',
      {},
      { secondStep: true, setup: true },
      'security',
    ],
    ['a required second step later on too', DONE, { secondStep: true }, 'security'],
    ['a new account’s own screens', {}, { setup: true }, 'account'],
    ['the install’s setup after those', DONE, { setup: true }, 'setup'],
    ['nothing once all is done', DONE, {}, 'leave'],
  ] as const)('shows %s', (_case, user, needs, screen) => {
    expect(welcomeScreen(user, needs)).toBe(screen)
  })
})

describe('welcomeGate', () => {
  it('sends a new account to its screens, remembering the page asked for', () => {
    expect(welcomeGate({}, at('/invite/abc?x=1'))).toEqual({ next: '/invite/abc?x=1' })
    expect(welcomeGate({}, at('/dashboard'))).toEqual({})
  })

  it('leaves everyone else, and the screens themselves, alone', () => {
    expect(welcomeGate(DONE, at('/acme'))).toBeNull()
    expect(welcomeGate({}, at('/welcome?next=/acme'))).toBeNull()
  })
})

describe('leavePath', () => {
  const globex = { token: 'inv-g', organization: 'Globex', landing: { org: 'globex' } }
  const consent = '/oauth/consent?exp=1&ba_param=a&ba_param=b'

  it.each([
    ['the page asked for, before the organization joined', [globex], consent, consent],
    [
      'the organization joined, when nothing else was asked for',
      [globex],
      undefined,
      '/globex/projects',
    ],
    [
      'the organization joined, not its used-up invite',
      [globex],
      '/invite/inv-g?x=1',
      '/globex/projects',
    ],
    ['another invite they opened', [globex], '/invite/inv-other', '/invite/inv-other'],
    ['the list of organizations after joining two', [globex, globex], undefined, '/dashboard'],
  ] as const)('goes to %s', (_case, joined, next, path) => {
    expect(leavePath([...joined], next)).toBe(path)
  })
})
