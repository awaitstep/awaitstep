/**
 * Who the client is — the key for every rate limit and the address recorded
 * on sessions.
 *
 * A forwarding header is a claim, and only a trusted hop may make one. Trust
 * is never inferred from an address the request came from: user workflow
 * code runs on the same host (Node test sessions, local dev) and reaches the
 * API from loopback or the container network like any proxy would.
 *
 * - `edge` (Workers): Cloudflare's edge writes `cf-connecting-ip` on every
 *   request and no client can set it.
 * - `proxied` (Node): a hop proves itself with a secret in
 *   `X-AwaitStep-Proxy` and names the client in `X-AwaitStep-Client`. The
 *   web server does this for its own SSR calls with a per-process secret;
 *   a self-managed reverse proxy does it with `TRUSTED_PROXY_SECRET`. For
 *   managed platforms whose load balancers cannot add headers,
 *   `TRUSTED_PROXIES` opts their address ranges into `X-Forwarded-For`.
 *   Platforms that publish no ranges (Railway, Render) use
 *   `TRUSTED_PROXY_HOPS`: the client is the entry that many places from the
 *   right of `X-Forwarded-For`, whoever connected.
 *   Everyone else is keyed on their own connection.
 *
 * A proxy that cannot work out the client itself — Coolify's Traefik, behind
 * a CDN — forwards the CDN's own header untouched;
 * `TRUSTED_CLIENT_IP_HEADER` names it, and a proven hop's copy is read first.
 */
export type ClientIpPolicy =
  | { mode: 'edge'; header: string }
  | {
      mode: 'proxied'
      proxySecrets: readonly string[]
      trustedProxies: readonly string[]
      /** `TRUSTED_PROXY_HOPS`: how many proxies append to `X-Forwarded-For`. */
      trustedHops?: number
      /**
       * `TRUSTED_CLIENT_IP_HEADER`: a header the trusted hop forwards from the
       * CDN, read as the client before the headers the hop writes itself.
       */
      trustedClientHeader?: string
      /**
       * This machine's own addresses (loopback is always included). A
       * connection from one of them is code on this host, such as a test
       * session's workflow, never the platform's proxy, so the hop count
       * doesn't apply to it.
       */
      hostAddresses?: readonly string[]
    }

/** A trusted hop's proof — a secret only the hop and the API know. */
export const PROXY_SECRET_HEADER = 'x-awaitstep-proxy'
/** The client a trusted hop resolved. Ignored without a valid secret. */
export const PROXY_CLIENT_HEADER = 'x-awaitstep-client'
/**
 * The header the API hands better-auth the resolved address in. Overwritten
 * on every request before better-auth sees it.
 */
export const CLIENT_IP_HEADER = 'x-awaitstep-client-ip'

/** Most proxies `TRUSTED_PROXY_HOPS` may count — more is a typo, not a setup. */
export const MAX_TRUSTED_HOPS = 10

/** Shortest `TRUSTED_PROXY_SECRET` accepted — guessable secrets are no proof. */
export const MIN_PROXY_SECRET_LENGTH = 32

/**
 * Headers a proven hop writes itself, or that only AwaitStep writes, so none
 * of them names a client a hop forwards from a CDN.
 */
const NOT_CLIENT_HEADERS = ['x-forwarded-for', 'x-real-ip', 'forwarded']
const AWAITSTEP_HEADER_PREFIX = 'x-awaitstep-'

/** RFC 7230's header-name characters, which are also a lowercased name's. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

/** Why `TRUSTED_CLIENT_IP_HEADER` cannot name this header, or null when it can. */
function clientHeaderProblem(name: string): string | null {
  if (!HEADER_NAME.test(name)) return 'it is not a header name'
  if (NOT_CLIENT_HEADERS.includes(name)) {
    return 'a proven hop already writes it, so it cannot also be the CDN’s'
  }
  if (name.startsWith(AWAITSTEP_HEADER_PREFIX)) return 'AwaitStep writes it'
  return null
}

interface HeaderSource {
  header: (name: string) => string | undefined
}

type Parsed = { family: 4; value: number } | { family: 6; value: bigint }

interface Network {
  family: 4 | 6
  value: number | bigint
  bits: number
}

/** A policy prepared once at startup: CIDRs parsed, secrets ready to compare. */
export type CompiledClientIpPolicy =
  | { mode: 'edge'; header: string }
  | {
      mode: 'proxied'
      proxySecrets: readonly string[]
      networks: readonly Network[]
      /** 0 when `TRUSTED_PROXY_HOPS` is unset. */
      hops: number
      /** Lowercased; absent when `TRUSTED_CLIENT_IP_HEADER` is unset. */
      trustedClientHeader?: string
      /** Loopback and `hostAddresses`: peers the hop count never applies to. */
      host: readonly Network[]
    }

function parseIPv4(text: string): number | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet > 255) return null
    value = value * 256 + octet
  }
  return value
}

function parseIPv6(text: string): bigint | null {
  let head = text
  let tailV4: number | null = null
  if (head.includes('.')) {
    const lastColon = head.lastIndexOf(':')
    tailV4 = parseIPv4(head.slice(lastColon + 1))
    if (tailV4 === null) return null
    head = `${head.slice(0, lastColon + 1)}0:0`
  }
  const halves = head.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const groups = [...left, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...right]
  let value = 0n
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null
    value = (value << 16n) + BigInt(parseInt(group, 16))
  }
  if (tailV4 !== null) value = (value & ~0xffffffffn) | BigInt(tailV4)
  return value
}

// Some proxies and load balancers write `ip:port`, or `[v6]:port`.
function withoutPort(text: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(text)
  if (bracketed) return bracketed[1]!
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(text)
  if (v4WithPort) return v4WithPort[1]!
  return text
}

function parse(raw: string | undefined): Parsed | null {
  if (!raw) return null
  const text = withoutPort(raw.trim()).split('%')[0]!
  if (text === '') return null
  const v4 = parseIPv4(text)
  if (v4 !== null) return { family: 4, value: v4 }
  const v6 = parseIPv6(text)
  if (v6 === null) return null
  // `::ffff:a.b.c.d` is an IPv4 client on a dual-stack socket: one client,
  // one key, whichever way the socket reported it.
  if (v6 >> 32n === 0xffffn) return { family: 4, value: Number(v6 & 0xffffffffn) }
  return { family: 6, value: v6 }
}

function format(ip: Parsed): string {
  if (ip.family === 4) {
    const v = ip.value
    return [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.')
  }
  const groups: string[] = []
  for (let shift = 112n; shift >= 0n; shift -= 16n) {
    groups.push(((ip.value >> shift) & 0xffffn).toString(16))
  }
  return groups.join(':')
}

function parseNetwork(cidr: string): Network | null {
  const [base, bitsText, extra] = cidr.trim().split('/')
  if (extra !== undefined) return null
  const address = parse(base)
  if (!address) return null
  const width = address.family === 4 ? 32 : 128
  const bits = bitsText === undefined ? width : Number(bitsText)
  if (bitsText !== undefined && !/^\d+$/.test(bitsText)) return null
  if (!Number.isInteger(bits) || bits < 0 || bits > width) return null
  return { family: address.family, value: address.value, bits }
}

function inNetwork(network: Network, ip: Parsed): boolean {
  if (network.family !== ip.family) return false
  if (ip.family === 4) {
    const mask = network.bits === 0 ? 0 : (0xffffffff << (32 - network.bits)) >>> 0
    return (ip.value & mask) >>> 0 === ((network.value as number) & mask) >>> 0
  }
  const shift = BigInt(128 - network.bits)
  return ip.value >> shift === (network.value as bigint) >> shift
}

// Compared in full whatever the content, so the time taken says nothing
// about how much of a guess was right.
function sameSecret(given: string, expected: string): boolean {
  let diff = given.length ^ expected.length
  for (let i = 0; i < expected.length; i++) {
    diff |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i)
  }
  return diff === 0
}

/**
 * Validates a policy and prepares it for the hot path. Throws on an invalid
 * trusted-proxy entry, a hop count out of range, both hops and ranges, or a
 * short secret: a typo there would silently leave every user sharing the
 * proxy's rate limits (or let them pick their own), so startup refuses.
 */
const LOOPBACK = ['127.0.0.0/8', '::1/128']

export function compileClientIpPolicy(policy: ClientIpPolicy): CompiledClientIpPolicy {
  if (policy.mode === 'edge') return policy
  const networks = policy.trustedProxies.map((cidr) => {
    const network = parseNetwork(cidr)
    if (!network) throw new Error(`TRUSTED_PROXIES: "${cidr}" is not an IP address or CIDR range`)
    return network
  })
  for (const secret of policy.proxySecrets) {
    if (secret.length < MIN_PROXY_SECRET_LENGTH) {
      throw new Error(
        `TRUSTED_PROXY_SECRET must be at least ${MIN_PROXY_SECRET_LENGTH} characters (generate one with: openssl rand -hex 32)`,
      )
    }
  }
  const hops = policy.trustedHops
  if (hops !== undefined) {
    if (!Number.isInteger(hops) || hops < 1 || hops > MAX_TRUSTED_HOPS) {
      throw new Error(`TRUSTED_PROXY_HOPS must be a whole number from 1 to ${MAX_TRUSTED_HOPS}`)
    }
    if (networks.length > 0) {
      throw new Error('Set TRUSTED_PROXY_HOPS or TRUSTED_PROXIES, not both')
    }
  }
  const host = [...LOOPBACK, ...(policy.hostAddresses ?? [])].flatMap((address) => {
    const network = parseNetwork(address)
    return network ? [network] : []
  })
  const trustedClientHeader = policy.trustedClientHeader?.trim().toLowerCase() || undefined
  if (trustedClientHeader) {
    const problem = clientHeaderProblem(trustedClientHeader)
    if (problem) {
      throw new Error(
        `TRUSTED_CLIENT_IP_HEADER="${trustedClientHeader}" cannot name the client: ${problem}. Set it to the header your proxy forwards from the CDN, such as CF-Connecting-IP`,
      )
    }
  }
  return {
    mode: 'proxied',
    proxySecrets: policy.proxySecrets,
    networks,
    hops: hops ?? 0,
    host,
    ...(trustedClientHeader && { trustedClientHeader }),
  }
}

/**
 * Cloudflare sets `CF-Connecting-IP` to this address on a Worker's subrequest
 * to a host outside its zones, so it names Cloudflare, never a visitor.
 */
const CLOUDFLARE_SUBREQUEST_PLACEHOLDER = '2a06:98c0:3600:0:0:0:0:103'

function isCloudflareSubrequestPlaceholder(ip: Parsed | null): boolean {
  return !!ip && format(ip) === CLOUDFLARE_SUBREQUEST_PLACEHOLDER
}

/** The first of these that names a visitor rather than that placeholder. */
function visitorAddress(...addresses: (Parsed | null)[]): Parsed | null {
  return addresses.find((ip) => !!ip && !isCloudflareSubrequestPlaceholder(ip)) ?? null
}

/**
 * The client's address under `policy`, or undefined when nothing names one.
 *
 * `proxied`: a request carrying a valid proxy secret is a trusted hop. With
 * `TRUSTED_CLIENT_IP_HEADER` set, the client is the CDN header the hop
 * forwarded; otherwise it is what the hop stated in `X-AwaitStep-Client`, or
 * the headers the hop wrote itself. A request without a proof is a TCP peer
 * inside a `TRUSTED_PROXIES` range, which forwarded the request, so
 * `X-Forwarded-For` is read from the right — each proxy appends the address
 * it saw — skipping trusted hops; the first untrusted entry is the client.
 * With `TRUSTED_PROXY_HOPS`, the client is the entry that many places from
 * the right, and a shorter header names no one: the entries left of it are
 * the client's own words. A connection from this host itself skips the
 * count: workflow code runs here and could write any header. Anyone else is
 * the client themselves.
 */
export function resolveClientIp(
  req: HeaderSource,
  peer: string | undefined,
  policy: CompiledClientIpPolicy,
): string | undefined {
  if (policy.mode === 'edge') {
    const ip = visitorAddress(parse(req.header(policy.header)))
    return ip ? format(ip) : undefined
  }

  const proof = req.header(PROXY_SECRET_HEADER)
  if (proof && policy.proxySecrets.some((secret) => sameSecret(proof, secret))) {
    // A proxy that cannot work out the client itself — Traefik behind a CDN —
    // forwards the CDN's own header untouched, while X-Real-IP holds what
    // connected (the CDN's edge). The proof above is what makes its copy
    // believable; without one it is a claim like any other and is ignored.
    const forwarded = visitorAddress(
      policy.trustedClientHeader ? parse(req.header(policy.trustedClientHeader)) : null,
    )
    if (forwarded) return format(forwarded)
    // The proof is what matters; where the address rides depends on what the
    // proxy can write. Some (Traefik's static header middleware) can add the
    // secret but not a computed header, and set X-Real-IP / X-Forwarded-For
    // themselves — the rightmost entry is the one this proven hop appended.
    // A client header that is there but unreadable ends it: a proxy that
    // appended to one the client sent leaves `forged, real`, and falling back
    // would hand the client's own X-Real-IP the key.
    const stated = req.header(PROXY_CLIENT_HEADER)
    if (stated) {
      const named = parse(stated)
      if (!named) return undefined
      // Cloudflare's placeholder names Cloudflare, not a visitor: take what
      // the hop wrote instead, as for the CDN header above.
      if (!isCloudflareSubrequestPlaceholder(named)) return format(named)
    }
    const lastForwarded = (req.header('x-forwarded-for') ?? '').split(',').pop()
    const named = visitorAddress(parse(req.header('x-real-ip')), parse(lastForwarded))
    return named ? format(named) : undefined
  }

  if (policy.hops > 0 && !fromThisHost(peer, policy)) {
    const chain = forwardedChain(req)
    const named = visitorAddress(parse(chain[chain.length - policy.hops]))
    return named ? format(named) : undefined
  }

  const peerIp = parse(peer)
  if (!peerIp) return undefined
  const trusted = (ip: Parsed) => policy.networks.some((network) => inNetwork(network, ip))
  if (!trusted(peerIp))
    return isCloudflareSubrequestPlaceholder(peerIp) ? undefined : format(peerIp)

  const chain = forwardedChain(req)
  let nearest = peerIp
  for (let i = chain.length - 1; i >= 0; i--) {
    const hop = parse(chain[i])
    // A trusted proxy wrote garbage: nothing further left can be believed.
    if (!hop) return format(nearest)
    // Nor can the placeholder: it is Cloudflare speaking, not a client.
    if (isCloudflareSubrequestPlaceholder(hop)) return format(nearest)
    if (!trusted(hop)) return format(hop)
    nearest = hop
  }
  return format(nearest)
}

function forwardedChain(req: HeaderSource): string[] {
  return (req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

/**
 * The rate-limit bucket for an address. IPv6 is keyed by its /64: a single
 * subscriber is routinely handed a whole /64, and per-/128 buckets would let
 * it rotate addresses for fresh limits.
 */
export function rateLimitKey(ip: string | undefined): string {
  const parsed = parse(ip)
  if (!parsed) return 'unknown'
  if (parsed.family === 4) return format(parsed)
  const prefix = (parsed.value >> 64n) << 64n
  return `${format({ family: 6, value: prefix })}/64`
}

/** `TRUSTED_PROXIES` as a list; validation happens in compileClientIpPolicy. */
export function parseTrustedProxies(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

export type ProxiedClientIpPolicy = Extract<ClientIpPolicy, { mode: 'proxied' }>

/**
 * `TRUSTED_PROXY_HOPS` as a number (NaN when it is not one), or undefined
 * when unset; validation happens in compileClientIpPolicy.
 */
export function parseTrustedHops(value: string | undefined): number | undefined {
  const text = value?.trim()
  if (!text) return undefined
  return /^\d+$/.test(text) ? Number(text) : Number.NaN
}

/**
 * The Node entries' policy, from `TRUSTED_PROXY_SECRET`, `TRUSTED_PROXIES`,
 * `TRUSTED_PROXY_HOPS` and `TRUSTED_CLIENT_IP_HEADER`.
 */
export function clientIpPolicyFromEnv(
  env: Record<string, string | undefined>,
): ProxiedClientIpPolicy {
  const secret = env['TRUSTED_PROXY_SECRET']
  const trustedHops = parseTrustedHops(env['TRUSTED_PROXY_HOPS'])
  const trustedClientHeader = env['TRUSTED_CLIENT_IP_HEADER']?.trim()
  return {
    mode: 'proxied',
    proxySecrets: secret ? [secret] : [],
    trustedProxies: parseTrustedProxies(env['TRUSTED_PROXIES']),
    ...(trustedHops !== undefined && { trustedHops }),
    ...(trustedClientHeader && { trustedClientHeader }),
  }
}

/** The docs page both proxy warnings send the operator to. */
export const VISITOR_ADDRESSES_DOCS_URL =
  'https://docs.awaitstep.dev/installation/visitor-addresses'

/** Logged once per process when `ignoresForwarding` first holds. */
export const IGNORED_FORWARDING_WARNING = `A request named its client in X-Forwarded-For / X-Real-IP without proving it came from a trusted proxy, so the header was ignored. If AwaitStep runs behind a reverse proxy, set TRUSTED_PROXY_SECRET and have the proxy send it (on Railway or Render, set TRUSTED_PROXY_HOPS=1) — until then every user shares the proxy’s rate limits. See ${VISITOR_ADDRESSES_DOCS_URL}`

/**
 * Logged once per process when `hasMismatchedProof` first holds: the proxy
 * sent a proof, but not this instance's secret. Different from the warning
 * above, which means no proof arrived at all — often a proxy that was never
 * told to send one.
 */
export const MISMATCHED_PROOF_WARNING = `A request carried X-AwaitStep-Proxy, but its value matches no TRUSTED_PROXY_SECRET: the proxy and AwaitStep hold different secrets, so the proxy was not believed. Give both the same value, and make sure the proxy sends it filled in. See ${VISITOR_ADDRESSES_DOCS_URL}`

/** Logged at Node startup when no proxy trust setting is configured. */
export const NO_PROXY_TRUST_WARNING = `TRUSTED_PROXY_SECRET is not set: X-Forwarded-For is ignored and every client is keyed on its own connection. Behind a reverse proxy that means every user shares the proxy’s address and rate limits — set TRUSTED_PROXY_SECRET and have the proxy send it, or on Railway and Render set TRUSTED_PROXY_HOPS=1. See ${VISITOR_ADDRESSES_DOCS_URL}`

/** Logged at Node startup when the CDN header is set but nothing can prove the proxy. */
export const CLIENT_HEADER_WITHOUT_PROOF_WARNING = `TRUSTED_CLIENT_IP_HEADER is set, but TRUSTED_PROXY_SECRET is not: the header is only read from a request the proxy proved, so it is ignored and every visitor is still keyed on the proxy’s address. Set TRUSTED_PROXY_SECRET and have the proxy send it. See ${VISITOR_ADDRESSES_DOCS_URL}`

/**
 * True when a request carries a proof that matches no `TRUSTED_PROXY_SECRET`
 * — the proxy was given a different secret, or sends a stale one. A missing
 * proof is a proxy that was never told to send one; this says the two sides
 * disagree, which is why the log names it separately. With no secret
 * configured there is nothing to match, so a header is not a mismatch: the
 * ignored-forwarding warning is the one that setup needs.
 */
export function hasMismatchedProof(req: HeaderSource, policy: CompiledClientIpPolicy): boolean {
  if (policy.mode === 'edge' || policy.proxySecrets.length === 0) return false
  const proof = req.header(PROXY_SECRET_HEADER)
  return !!proof && !policy.proxySecrets.some((secret) => sameSecret(proof, secret))
}

/**
 * True when a request names a client in a forwarding header that `policy`
 * will not believe — no valid proof, peer outside `TRUSTED_PROXIES`, and
 * no `TRUSTED_PROXY_HOPS` (or a peer on this host, which hops never cover).
 * On a
 * deployment behind a proxy that was never given `TRUSTED_PROXY_SECRET`,
 * every request looks like this, and every user shares one rate limit.
 */
export function ignoresForwarding(
  req: HeaderSource,
  peer: string | undefined,
  policy: CompiledClientIpPolicy,
): boolean {
  if (policy.mode === 'edge') return false
  const claimsClient =
    req.header('x-forwarded-for') ||
    req.header('x-real-ip') ||
    (policy.trustedClientHeader ? req.header(policy.trustedClientHeader) : undefined)
  if (!claimsClient) return false
  const proof = req.header(PROXY_SECRET_HEADER)
  if (proof && policy.proxySecrets.some((secret) => sameSecret(proof, secret))) return false
  if (policy.hops > 0 && !fromThisHost(peer, policy)) return false
  const peerIp = parse(peer)
  return !peerIp || !policy.networks.some((network) => inNetwork(network, peerIp))
}

/**
 * The headers to hand better-auth: the caller's own copy of
 * `CLIENT_IP_HEADER` dropped, the resolved address in its place. Every call
 * into better-auth goes through this — it reads that header for its rate
 * limits and session records, and a client must never get to set it.
 */
export function headersForAuth(raw: Headers, clientIp: string | undefined): Headers {
  const headers = new Headers(raw)
  headers.delete(CLIENT_IP_HEADER)
  if (clientIp) headers.set(CLIENT_IP_HEADER, clientIp)
  return headers
}

function fromThisHost(
  peer: string | undefined,
  policy: Extract<CompiledClientIpPolicy, { mode: 'proxied' }>,
): boolean {
  const peerIp = parse(peer)
  return !!peerIp && policy.host.some((network) => inNetwork(network, peerIp))
}
