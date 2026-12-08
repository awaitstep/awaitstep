import { describe, expect, it } from 'vitest'
import {
  DOMAIN_NOT_ALLOWED,
  SIGNUPS_OFF,
  emailDomainAllowed,
  isSelfHostSwitch,
  normalizeDomain,
  parseAllowedDomains,
  signUpProblem,
  signInLinkWithheld,
  parseRegistryUrl,
  readInstancePublicRules,
  REGISTRY_URL_INVALID,
  REGISTRY_URL_PRIVATE,
  describeInstanceChange,
  someoneAt,
} from '../instance-settings.js'

describe('normalizeDomain', () => {
  it.each([
    ['acme.com', 'acme.com'],
    ['  @Acme.COM ', 'acme.com'],
    ['mail.acme.co.uk', 'mail.acme.co.uk'],
    ['acme', null],
    ['acme..com', null],
    ['-acme.com', null],
    ['ama@acme.com', null],
    ['https://acme.com', null],
    ['', null],
  ])('reads %j as %j', (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected)
  })
})

describe('parseAllowedDomains', () => {
  it('lowercases, keeps the order and drops repeats', () => {
    expect(parseAllowedDomains(['Acme.com', 'acme.dev', '@acme.com'])).toEqual({
      domains: ['acme.com', 'acme.dev'],
    })
  })

  it.each([
    ['not a list', 'acme.com'],
    ['an entry that is not a domain', ['acme.com', 'nope']],
    ['an entry that is not text', ['acme.com', 7]],
    ['more than fifty', Array.from({ length: 51 }, (_, i) => `d${i}.com`)],
  ])('refuses %s', (_label, input) => {
    expect(parseAllowedDomains(input)).toHaveProperty('error')
  })
})

describe('emailDomainAllowed', () => {
  it.each([
    ['ama@acme.com', ['acme.com'], true],
    ['Ama@ACME.com', ['acme.com'], true],
    ['ama@mail.acme.com', ['acme.com'], false],
    ['ama@notacme.com', ['acme.com'], false],
    ['ama@acme.com@evil.test', ['acme.com'], false],
    ['no-at-sign', ['acme.com'], false],
    ['anyone@anywhere.test', [], true],
  ])('%s against %j: %s', (email, domains, allowed) => {
    expect(emailDomainAllowed(email, domains)).toBe(allowed)
  })
})

describe('signUpProblem', () => {
  const open = { signups: 'open' as const, allowedDomains: [], invited: false }
  it.each([
    ['open sign-ups', open, null],
    ['invite-only without an invite', { ...open, signups: 'invited' as const }, SIGNUPS_OFF],
    ['invite-only with an invite', { ...open, signups: 'invited' as const, invited: true }, null],
    ['an address outside the domains', { ...open, allowedDomains: ['x.test'] }, DOMAIN_NOT_ALLOWED],
    [
      'an invited address outside the domains',
      { signups: 'invited' as const, allowedDomains: ['x.test'], invited: true },
      DOMAIN_NOT_ALLOWED,
    ],
  ])('%s', (_label, rules, problem) => {
    expect(signUpProblem('new@acme.com', rules)).toBe(problem)
  })
})

describe('isSelfHostSwitch', () => {
  it('leaves out the switches an owner must not flip from the page', () => {
    expect(isSelfHostSwitch('playground')).toBe(true)
    expect(isSelfHostSwitch('connections.ui')).toBe(false)
    expect(isSelfHostSwitch('connections.ownAccounts')).toBe(false)
    expect(isSelfHostSwitch('instance.settings')).toBe(false)
  })
})

describe('signInLinkWithheld', () => {
  it.each([
    ['open sign-ups: always mailed', 'open', false, false, false],
    ['invite-only, an account: mailed', 'invited', false, true, false],
    ['invite-only, an invitation: mailed', 'invited', true, false, false],
    ['invite-only, neither: withheld', 'invited', false, false, true],
  ] as const)('%s', (_case, signups, invited, hasAccount, withheld) => {
    expect(signInLinkWithheld({ signups, invited, hasAccount })).toBe(withheld)
  })
})

describe('parseRegistryUrl', () => {
  it.each([
    ['https://registry.example.com/nodes/', 'https://registry.example.com/nodes'],
    // The default port is no port.
    ['https://registry.example.com:443/', 'https://registry.example.com'],
    ['  https://Registry.Example.com  ', 'https://registry.example.com'],
    [
      'https://raw.githubusercontent.com/awaitstep/awaitstep/main/registry',
      'https://raw.githubusercontent.com/awaitstep/awaitstep/main/registry',
    ],
  ])('takes %s as %s', (input, url) => {
    expect(parseRegistryUrl(input)).toEqual({ url })
  })

  it.each([
    'http://registry.example.com',
    'ftp://registry.example.com',
    'https://user:pass@registry.example.com',
    'https://registry.example.com/?ref=main',
    'https://registry.example.com/#top',
    'https://registry.example.com/?',
    // A port lets an owner reach a service the host name alone wouldn't.
    'https://registry.example.com:8443',
    'not a url',
    '',
    `https://registry.example.com/${'a'.repeat(600)}`,
  ])('refuses %s as not a registry address', (input) => {
    expect(parseRegistryUrl(input)).toEqual({ error: REGISTRY_URL_INVALID })
  })

  it.each([
    'https://localhost/registry',
    'https://registry.localhost',
    'https://127.0.0.1',
    'https://2130706433',
    'https://10.0.0.5',
    'https://172.20.1.1',
    'https://192.168.1.10',
    'https://169.254.169.254/latest',
    'https://100.64.0.1',
    'https://198.18.0.1',
    'https://198.19.255.254',
    'https://0.0.0.0',
    'https://[::1]',
    'https://registry',
    'https://nas.local',
    'https://git.corp.internal',
  ])('refuses %s as a private address', (input) => {
    expect(parseRegistryUrl(input)).toEqual({ error: REGISTRY_URL_PRIVATE })
  })
})

describe('describeInstanceChange', () => {
  it.each([
    [{ signups: 'invited' as const }, 'Sign-ups: invited only'],
    [{ allowedDomains: [] }, 'Allowed domains: any'],
    [
      { orgCreation: 'owners' as const, requireSecondStep: true },
      'New organizations: owners only · Second step: required',
    ],
    [{ disabledFeatures: ['inbox'] }, 'Features off: inbox'],
    [{ auditLog: false }, 'Audit log: off'],
    [{ registryUrl: 'https://nodes.example.com/r' }, 'Node registry: nodes.example.com/r'],
    [{ registryUrl: null }, 'Node registry: the configured one'],
    [{ setupDone: true }, 'First-run setup done'],
  ])('words %j as %s', (change, words) => {
    expect(describeInstanceChange(change)).toBe(words)
  })
})

describe('someoneAt', () => {
  it.each([
    ['boss@globex.test', 'someone at globex.test'],
    ['odd@name@globex.test', 'someone at globex.test'],
    ['no-address', 'someone'],
  ])('names %s only by its domain: %s', (email, words) => {
    expect(someoneAt(email)).toBe(words)
  })
})

describe('readInstancePublicRules auditLog', () => {
  it.each([
    [{ signups: 'open' }, true],
    [{ signups: 'open', auditLog: true }, true],
    [{ signups: 'open', auditLog: false }, false],
  ])('%j → %s', (body, auditLog) => {
    expect(readInstancePublicRules(body)?.auditLog).toBe(auditLog)
  })
})

describe('readInstancePublicRules noOwnerYet', () => {
  it.each([
    [{ signups: 'open' }, false],
    [{ signups: 'open', noOwnerYet: true }, true],
    [{ signups: 'open', noOwnerYet: false }, false],
  ])('%j → %s', (body, noOwnerYet) => {
    expect(readInstancePublicRules(body)?.noOwnerYet).toBe(noOwnerYet)
  })
})
