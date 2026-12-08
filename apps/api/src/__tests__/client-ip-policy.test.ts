import { describe, it, expect } from 'vitest'
import {
  CLIENT_IP_HEADER,
  clientIpPolicyFromEnv,
  compileClientIpPolicy,
  hasMismatchedProof,
  headersForAuth,
  ignoresForwarding,
  PROXY_CLIENT_HEADER,
  PROXY_SECRET_HEADER,
  rateLimitKey,
  resolveClientIp,
} from '../lib/client-ip.js'

function headers(values: Record<string, string>) {
  return { header: (name: string) => values[name.toLowerCase()] }
}

const SECRET = 'a'.repeat(64)

const secretOnly = compileClientIpPolicy({
  mode: 'proxied',
  proxySecrets: [SECRET],
  trustedProxies: [],
})
const platform = compileClientIpPolicy({
  mode: 'proxied',
  proxySecrets: [],
  trustedProxies: ['10.0.0.0/8'],
})
const edge = compileClientIpPolicy({ mode: 'edge', header: 'cf-connecting-ip' })

describe('resolveClientIp — proxied (Node)', () => {
  it('keys any caller without proof on its own connection, whatever it claims', () => {
    // The spoof, from a direct client or from workflow code on this host.
    const claims = headers({
      'x-forwarded-for': '1.2.3.4',
      'x-real-ip': '5.6.7.8',
      'cf-connecting-ip': '9.9.9.9',
      [PROXY_CLIENT_HEADER]: '6.6.6.6',
    })
    expect(resolveClientIp(claims, '203.0.113.50', secretOnly)).toBe('203.0.113.50')
    // Loopback is not trusted by address: test sessions and local dev run
    // user code on this host.
    expect(resolveClientIp(claims, '127.0.0.1', secretOnly)).toBe('127.0.0.1')
  })

  it('takes the client a hop names when it proves itself with the secret', () => {
    const req = headers({ [PROXY_SECRET_HEADER]: SECRET, [PROXY_CLIENT_HEADER]: '198.51.100.7' })
    expect(resolveClientIp(req, '127.0.0.1', secretOnly)).toBe('198.51.100.7')
  })

  it('refuses a wrong or partial secret', () => {
    for (const proof of ['', 'b'.repeat(64), SECRET.slice(0, 63), `${SECRET}x`]) {
      const req = headers({ [PROXY_SECRET_HEADER]: proof, [PROXY_CLIENT_HEADER]: '6.6.6.6' })
      expect(resolveClientIp(req, '127.0.0.1', secretOnly), proof).toBe('127.0.0.1')
    }
  })

  it('falls back to the standard headers a proven hop set itself', () => {
    // Traefik: a static header carries the secret; it sets X-Real-IP and
    // appends to X-Forwarded-For on its own.
    expect(
      resolveClientIp(
        headers({ [PROXY_SECRET_HEADER]: SECRET, 'x-real-ip': '198.51.100.8' }),
        '172.18.0.2',
        secretOnly,
      ),
    ).toBe('198.51.100.8')
    expect(
      resolveClientIp(
        headers({ [PROXY_SECRET_HEADER]: SECRET, 'x-forwarded-for': '6.6.6.6, 198.51.100.9' }),
        '172.18.0.2',
        secretOnly,
      ),
    ).toBe('198.51.100.9')
  })

  it('gives no address when a proven hop names nothing usable', () => {
    const req = headers({ [PROXY_SECRET_HEADER]: SECRET, [PROXY_CLIENT_HEADER]: 'nonsense' })
    expect(resolveClientIp(req, '127.0.0.1', secretOnly)).toBe(undefined)
  })

  it('does not fall back to X-Real-IP when the stated client is unreadable', () => {
    // A proxy that appends to the client's own header leaves `forged, real`.
    const req = headers({
      [PROXY_SECRET_HEADER]: SECRET,
      [PROXY_CLIENT_HEADER]: '6.6.6.6, 198.51.100.7',
      'x-real-ip': '6.6.6.7',
      'x-forwarded-for': '6.6.6.8',
    })
    expect(resolveClientIp(req, '127.0.0.1', secretOnly)).toBe(undefined)
  })

  it('reads X-Forwarded-For right to left from an opted-in platform range', () => {
    // A managed load balancer appends the address it saw.
    const req = headers({ 'x-forwarded-for': '6.6.6.6, 198.51.100.7' })
    expect(resolveClientIp(req, '10.1.2.3', platform)).toBe('198.51.100.7')
    // The same chain from outside the range is just a claim.
    expect(resolveClientIp(req, '203.0.113.9', platform)).toBe('203.0.113.9')
  })

  it('strips ports a balancer writes, in X-Forwarded-For and on the peer', () => {
    expect(
      resolveClientIp(headers({ 'x-forwarded-for': '198.51.100.7:41234' }), '10.0.0.1', platform),
    ).toBe('198.51.100.7')
    expect(
      resolveClientIp(headers({ 'x-forwarded-for': '[2001:db8::1]:443' }), '10.0.0.1', platform),
    ).toBe('2001:db8:0:0:0:0:0:1')
  })

  it('ignores empty and garbage forwarding entries', () => {
    expect(resolveClientIp(headers({ 'x-forwarded-for': ' , ' }), '10.0.0.1', platform)).toBe(
      '10.0.0.1',
    )
    expect(
      resolveClientIp(headers({ 'x-forwarded-for': 'evil, junk' }), '10.0.0.1', platform),
    ).toBe('10.0.0.1')
  })

  it('normalizes IPv4-mapped and bracketed IPv6 peers', () => {
    expect(resolveClientIp(headers({}), '::ffff:203.0.113.5', secretOnly)).toBe('203.0.113.5')
    expect(resolveClientIp(headers({}), '[2001:db8::1]', secretOnly)).toBe('2001:db8:0:0:0:0:0:1')
  })
})

describe('resolveClientIp — edge (Workers)', () => {
  it('trusts the edge header and nothing else', () => {
    expect(
      resolveClientIp(
        headers({ 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '6.6.6.6' }),
        undefined,
        edge,
      ),
    ).toBe('198.51.100.7')
    expect(resolveClientIp(headers({ 'x-forwarded-for': '6.6.6.6' }), undefined, edge)).toBe(
      undefined,
    )
    expect(resolveClientIp(headers({ 'cf-connecting-ip': '' }), undefined, edge)).toBe(undefined)
  })

  it('does not take Cloudflare’s subrequest placeholder on Workers either', () => {
    expect(
      resolveClientIp(headers({ 'cf-connecting-ip': '2a06:98c0:3600::103' }), undefined, edge),
    ).toBe(undefined)
  })
})

describe('TRUSTED_CLIENT_IP_HEADER', () => {
  const behindCloudflare = compileClientIpPolicy({
    mode: 'proxied',
    proxySecrets: [SECRET],
    trustedProxies: [],
    trustedClientHeader: 'CF-Connecting-IP',
  })

  it('takes the visitor from the CDN header a proven hop forwards', () => {
    const req = headers({ [PROXY_SECRET_HEADER]: SECRET, 'cf-connecting-ip': '198.51.100.7' })
    expect(resolveClientIp(req, '172.19.0.3', behindCloudflare)).toBe('198.51.100.7')
  })

  it('prefers it over the headers the proxy writes itself', () => {
    // Coolify's Traefik sets X-Real-IP to the Cloudflare edge it came from,
    // and empties the X-AwaitStep-Client a client sent.
    const req = headers({
      [PROXY_SECRET_HEADER]: SECRET,
      'cf-connecting-ip': '198.51.100.7',
      'x-real-ip': '162.159.113.4',
      'x-forwarded-for': '162.159.113.4',
      [PROXY_CLIENT_HEADER]: '',
    })
    expect(resolveClientIp(req, '172.19.0.3', behindCloudflare)).toBe('198.51.100.7')
  })

  it('falls back to what the proxy wrote when the CDN header is absent or unreadable', () => {
    const stated = headers({ [PROXY_SECRET_HEADER]: SECRET, [PROXY_CLIENT_HEADER]: '198.51.100.6' })
    expect(resolveClientIp(stated, '172.19.0.3', behindCloudflare)).toBe('198.51.100.6')
    const unreadable = headers({
      [PROXY_SECRET_HEADER]: SECRET,
      'cf-connecting-ip': 'nonsense',
      'x-real-ip': '162.159.113.4',
    })
    expect(resolveClientIp(unreadable, '172.19.0.3', behindCloudflare)).toBe('162.159.113.4')
  })

  it('never takes Cloudflare’s subrequest placeholder as a visitor', () => {
    const req = headers({
      [PROXY_SECRET_HEADER]: SECRET,
      'cf-connecting-ip': '2a06:98c0:3600::103',
      'x-real-ip': '162.159.113.4',
    })
    expect(resolveClientIp(req, '172.19.0.3', behindCloudflare)).toBe('162.159.113.4')
  })

  it('never takes the placeholder from another header a hop might use', () => {
    const stated = headers({
      [PROXY_SECRET_HEADER]: SECRET,
      [PROXY_CLIENT_HEADER]: '2a06:98c0:3600::103',
      'x-real-ip': '162.159.113.4',
    })
    expect(resolveClientIp(stated, '172.19.0.3', behindCloudflare)).toBe('162.159.113.4')
    const forwarded = headers({
      [PROXY_SECRET_HEADER]: SECRET,
      'x-real-ip': '2a06:98c0:3600::103',
      'x-forwarded-for': '6.6.6.6, 162.159.113.4',
    })
    expect(resolveClientIp(forwarded, '172.19.0.3', behindCloudflare)).toBe('162.159.113.4')
  })

  it('never takes the placeholder on the platform paths either', () => {
    const hops = compileClientIpPolicy({
      mode: 'proxied',
      proxySecrets: [],
      trustedProxies: [],
      trustedHops: 1,
    })
    const placed = headers({ 'x-forwarded-for': '2a06:98c0:3600::103' })
    expect(resolveClientIp(placed, '10.0.0.1', hops)).toBe(undefined)

    const ranged = compileClientIpPolicy({
      mode: 'proxied',
      proxySecrets: [],
      trustedProxies: ['10.0.0.0/8'],
    })
    expect(
      resolveClientIp(
        headers({ 'x-forwarded-for': '2a06:98c0:3600::103, 10.0.0.5' }),
        '10.0.0.1',
        ranged,
      ),
    ).toBe('10.0.0.5')
  })

  it('ignores the header without the proxy’s proof, so a made-up one buys nothing', () => {
    const forged = headers({ 'cf-connecting-ip': '198.51.100.7' })
    expect(resolveClientIp(forged, '203.0.113.50', behindCloudflare)).toBe('203.0.113.50')
    const wrongProof = headers({
      'cf-connecting-ip': '198.51.100.7',
      [PROXY_SECRET_HEADER]: 'b'.repeat(64),
    })
    expect(resolveClientIp(wrongProof, '203.0.113.50', behindCloudflare)).toBe('203.0.113.50')
  })

  it('limits six made-up addresses by the one connection they came from', () => {
    for (let i = 1; i <= 6; i++) {
      const req = headers({ 'cf-connecting-ip': `198.51.100.${i}` })
      expect(rateLimitKey(resolveClientIp(req, '203.0.113.50', behindCloudflare)), `${i}`).toBe(
        '203.0.113.50',
      )
    }
  })

  const unchanged: readonly { name: string; values: Record<string, string>; peer: string }[] = [
    {
      name: 'a proven hop naming the client',
      values: { [PROXY_SECRET_HEADER]: SECRET, [PROXY_CLIENT_HEADER]: '198.51.100.7' },
      peer: '172.19.0.3',
    },
    {
      name: 'a proven hop that wrote X-Real-IP itself',
      values: { [PROXY_SECRET_HEADER]: SECRET, 'x-real-ip': '198.51.100.8' },
      peer: '172.19.0.3',
    },
    {
      name: 'a balancer in TRUSTED_PROXIES',
      values: { 'x-forwarded-for': '6.6.6.6, 198.51.100.9' },
      peer: '10.1.2.3',
    },
    { name: 'a direct client', values: { 'x-forwarded-for': '6.6.6.6' }, peer: '203.0.113.50' },
    {
      name: 'workflow code on this host',
      values: { 'x-forwarded-for': '6.6.6.6' },
      peer: '127.0.0.1',
    },
  ]
  it.each(unchanged)('leaves $name alone while the CDN header is not sent', ({ values, peer }) => {
    const base = {
      mode: 'proxied' as const,
      proxySecrets: [SECRET],
      trustedProxies: ['10.0.0.0/8'],
    }
    const off = compileClientIpPolicy(base)
    const on = compileClientIpPolicy({ ...base, trustedClientHeader: 'CF-Connecting-IP' })
    expect(resolveClientIp(headers(values), peer, on)).toBe(
      resolveClientIp(headers(values), peer, off),
    )
  })

  it('leaves TRUSTED_PROXY_HOPS alone', () => {
    const hops = (trustedClientHeader?: string) =>
      compileClientIpPolicy({
        mode: 'proxied',
        proxySecrets: [],
        trustedProxies: [],
        trustedHops: 1,
        ...(trustedClientHeader && { trustedClientHeader }),
      })
    const req = headers({
      'cf-connecting-ip': '198.51.100.7',
      'x-forwarded-for': '6.6.6.6, 198.51.100.9',
    })
    expect(resolveClientIp(req, '10.0.0.1', hops('CF-Connecting-IP'))).toBe(
      resolveClientIp(req, '10.0.0.1', hops()),
    )
  })

  it('lowercases the name it reads', () => {
    // A source that matches names exactly: only a lowercased name finds it.
    const lowerOnly = {
      header: (name: string) => {
        if (name === 'cf-connecting-ip') return '198.51.100.7'
        if (name === PROXY_SECRET_HEADER) return SECRET
        return undefined
      },
    }
    expect(resolveClientIp(lowerOnly, '172.19.0.3', behindCloudflare)).toBe('198.51.100.7')
  })

  it.each([
    'x-forwarded-for',
    'X-Real-IP',
    'Forwarded',
    'x-awaitstep-client',
    'X-AwaitStep-Client-IP',
    'not a header',
  ])('refuses %o at startup', (name) => {
    expect(() =>
      compileClientIpPolicy({
        mode: 'proxied',
        proxySecrets: [],
        trustedProxies: [],
        trustedClientHeader: name,
      }),
    ).toThrow(/TRUSTED_CLIENT_IP_HEADER/)
  })

  it('takes a blank setting as unset', () => {
    expect(
      compileClientIpPolicy({
        mode: 'proxied',
        proxySecrets: [],
        trustedProxies: [],
        trustedClientHeader: '  ',
      }),
    ).not.toHaveProperty('trustedClientHeader')
  })
})

describe('compileClientIpPolicy', () => {
  it('refuses a malformed trusted-proxy entry at startup instead of ignoring it', () => {
    for (const bad of ['172.16.0.0/40', '10.0.0.0/abc', 'caddy', '10.0.0.0/8/1']) {
      expect(
        () => compileClientIpPolicy({ mode: 'proxied', proxySecrets: [], trustedProxies: [bad] }),
        bad,
      ).toThrow(/TRUSTED_PROXIES/)
    }
  })

  it('refuses a short secret', () => {
    expect(() =>
      compileClientIpPolicy({ mode: 'proxied', proxySecrets: ['short'], trustedProxies: [] }),
    ).toThrow(/TRUSTED_PROXY_SECRET/)
  })
})

describe('rateLimitKey', () => {
  it('keys IPv4 by address and IPv6 by /64', () => {
    expect(rateLimitKey('203.0.113.5')).toBe('203.0.113.5')
    expect(rateLimitKey('2001:db8:1:2:aaaa::1')).toBe(rateLimitKey('2001:db8:1:2:bbbb::9'))
    expect(rateLimitKey('2001:db8:1:2::1')).not.toBe(rateLimitKey('2001:db8:1:3::1'))
    expect(rateLimitKey(undefined)).toBe('unknown')
  })
})

describe('clientIpPolicyFromEnv', () => {
  it('reads the secret and the platform ranges, and trusts no one without them', () => {
    expect(
      clientIpPolicyFromEnv({
        TRUSTED_PROXY_SECRET: SECRET,
        TRUSTED_PROXIES: '10.0.0.0/8, fd00::/8 ,,',
      }),
    ).toEqual({
      mode: 'proxied',
      proxySecrets: [SECRET],
      trustedProxies: ['10.0.0.0/8', 'fd00::/8'],
    })
    expect(clientIpPolicyFromEnv({ TRUSTED_PROXY_SECRET: '' })).toEqual({
      mode: 'proxied',
      proxySecrets: [],
      trustedProxies: [],
    })
  })

  it('reads the CDN header name, and leaves it out when blank', () => {
    expect(clientIpPolicyFromEnv({ TRUSTED_CLIENT_IP_HEADER: ' CF-Connecting-IP ' })).toMatchObject(
      { trustedClientHeader: 'CF-Connecting-IP' },
    )
    expect(clientIpPolicyFromEnv({ TRUSTED_CLIENT_IP_HEADER: '' })).not.toHaveProperty(
      'trustedClientHeader',
    )
  })
})

describe('hasMismatchedProof', () => {
  it('is true only when a proof arrives that matches no secret', () => {
    expect(hasMismatchedProof(headers({}), secretOnly)).toBe(false)
    expect(hasMismatchedProof(headers({ [PROXY_SECRET_HEADER]: SECRET }), secretOnly)).toBe(false)
    expect(hasMismatchedProof(headers({ [PROXY_SECRET_HEADER]: 'b'.repeat(64) }), secretOnly)).toBe(
      true,
    )
    expect(
      hasMismatchedProof(headers({ [PROXY_SECRET_HEADER]: SECRET.slice(0, 63) }), secretOnly),
    ).toBe(true)
    expect(hasMismatchedProof(headers({ [PROXY_SECRET_HEADER]: 'b'.repeat(64) }), edge)).toBe(false)
    // No secret configured: there is nothing to match, so a header is not a
    // mismatch — the ignored-forwarding warning is the one that setup needs.
    expect(hasMismatchedProof(headers({ [PROXY_SECRET_HEADER]: 'b'.repeat(64) }), platform)).toBe(
      false,
    )
    // An empty value is the proxy having nothing to send, which is the
    // missing-middleware case the other warning covers.
    expect(hasMismatchedProof(headers({ [PROXY_SECRET_HEADER]: '' }), secretOnly)).toBe(false)
  })
})

describe('ignoresForwarding', () => {
  it('flags a forwarding claim only when nothing vouches for it', () => {
    const xff = { 'x-forwarded-for': '198.51.100.7' }
    expect(ignoresForwarding(headers(xff), '172.18.0.2', secretOnly)).toBe(true)
    expect(
      ignoresForwarding(headers({ 'x-real-ip': '198.51.100.7' }), '172.18.0.2', secretOnly),
    ).toBe(true)
    expect(ignoresForwarding(headers({}), '172.18.0.2', secretOnly)).toBe(false)
    expect(
      ignoresForwarding(
        headers({ ...xff, [PROXY_SECRET_HEADER]: SECRET }),
        '172.18.0.2',
        secretOnly,
      ),
    ).toBe(false)
    expect(ignoresForwarding(headers(xff), '10.1.2.3', platform)).toBe(false)
    expect(ignoresForwarding(headers(xff), '9.9.9.9', edge)).toBe(false)
  })

  it('flags the CDN header too, when it arrives without a proof', () => {
    const behindCloudflare = compileClientIpPolicy({
      mode: 'proxied',
      proxySecrets: [SECRET],
      trustedProxies: [],
      trustedClientHeader: 'CF-Connecting-IP',
    })
    const claim = { 'cf-connecting-ip': '198.51.100.7' }
    expect(ignoresForwarding(headers(claim), '172.19.0.3', behindCloudflare)).toBe(true)
    expect(
      ignoresForwarding(
        headers({ ...claim, [PROXY_SECRET_HEADER]: SECRET }),
        '172.19.0.3',
        behindCloudflare,
      ),
    ).toBe(false)
  })
})

describe('headersForAuth', () => {
  it('replaces a client-sent address and removes it when there is none to give', () => {
    const raw = new Headers({ [CLIENT_IP_HEADER]: '6.6.6.6', cookie: 'a=b' })
    const given = headersForAuth(raw, '203.0.113.50')
    expect(given.get(CLIENT_IP_HEADER)).toBe('203.0.113.50')
    expect(given.get('cookie')).toBe('a=b')
    expect(headersForAuth(raw, undefined).has(CLIENT_IP_HEADER)).toBe(false)
    // The original is left alone.
    expect(raw.get(CLIENT_IP_HEADER)).toBe('6.6.6.6')
  })
})

describe('TRUSTED_PROXY_HOPS', () => {
  const oneHop = compileClientIpPolicy({
    mode: 'proxied',
    proxySecrets: [SECRET],
    trustedProxies: [],
    trustedHops: 1,
  })
  const twoHops = compileClientIpPolicy({
    mode: 'proxied',
    proxySecrets: [],
    trustedProxies: [],
    trustedHops: 2,
  })

  it.each([
    ['the entry the platform appended', oneHop, '6.6.6.6, 203.0.113.9', '203.0.113.9'],
    ['that many places from the right', twoHops, '6.6.6.6, 203.0.113.9, 10.0.0.2', '203.0.113.9'],
    ['no one when the header is shorter than the count', twoHops, '203.0.113.9', undefined],
    ['no one without the header', oneHop, '', undefined],
    ['no one when the counted entry is garbage', oneHop, '6.6.6.6, nonsense', undefined],
  ])('names %s', (_, policy, forwarded, expected) => {
    const request = headers(forwarded ? { 'x-forwarded-for': forwarded } : {})
    expect(resolveClientIp(request, '10.0.0.1', policy)).toBe(expected)
  })

  it('still lets a hop with the proxy secret name the client', () => {
    const request = headers({
      [PROXY_SECRET_HEADER]: SECRET,
      [PROXY_CLIENT_HEADER]: '198.51.100.4',
      'x-forwarded-for': '6.6.6.6, 203.0.113.9',
    })
    expect(resolveClientIp(request, '127.0.0.1', oneHop)).toBe('198.51.100.4')
  })

  it.each([
    ['loopback', '127.0.0.1', '127.0.0.1'],
    ['IPv6 loopback', '::1', '0:0:0:0:0:0:0:1'],
    ['the IPv4 loopback on a dual-stack socket', '::ffff:127.0.0.1', '127.0.0.1'],
    ["one of this machine's own addresses", '172.17.0.5', '172.17.0.5'],
  ])('keys a connection from %s on that connection, whatever it forwards', (_, peer, key) => {
    const onThisHost = compileClientIpPolicy({
      mode: 'proxied',
      proxySecrets: [],
      trustedProxies: [],
      trustedHops: 1,
      hostAddresses: ['172.17.0.5', 'fe80::1%eth0'],
    })
    const forged = headers({ 'x-forwarded-for': '203.0.113.9' })
    expect(resolveClientIp(forged, peer, onThisHost)).toBe(key)
    expect(ignoresForwarding(forged, peer, onThisHost)).toBe(true)
  })

  it('does not warn about the forwarding header it reads', () => {
    expect(
      ignoresForwarding(headers({ 'x-forwarded-for': '203.0.113.9' }), '10.0.0.1', oneHop),
    ).toBe(false)
  })

  it.each([['0'], ['11'], ['abc'], ['1.5'], ['-1']])(
    'refuses TRUSTED_PROXY_HOPS=%s at startup',
    (value) => {
      expect(() =>
        compileClientIpPolicy(clientIpPolicyFromEnv({ TRUSTED_PROXY_HOPS: value })),
      ).toThrow('TRUSTED_PROXY_HOPS must be a whole number from 1 to 10')
    },
  )

  it('refuses hops and ranges together', () => {
    expect(() =>
      compileClientIpPolicy(
        clientIpPolicyFromEnv({ TRUSTED_PROXY_HOPS: '1', TRUSTED_PROXIES: '10.0.0.0/8' }),
      ),
    ).toThrow('Set TRUSTED_PROXY_HOPS or TRUSTED_PROXIES, not both')
  })

  it('reads the count from the environment, and leaves it out when blank', () => {
    expect(clientIpPolicyFromEnv({ TRUSTED_PROXY_HOPS: ' 2 ' })).toMatchObject({ trustedHops: 2 })
    expect(clientIpPolicyFromEnv({ TRUSTED_PROXY_HOPS: '' })).not.toHaveProperty('trustedHops')
  })
})
