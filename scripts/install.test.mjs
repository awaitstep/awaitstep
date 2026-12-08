import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = join(dirname(fileURLToPath(import.meta.url)), 'install.sh')
const root = mkdtempSync(join(tmpdir(), 'awaitstep-install-'))
after(() => rmSync(root, { recursive: true, force: true }))

// docker succeeds without doing anything. curl never reaches the network:
// it prints FAKE_CF_V4 / FAKE_CF_V6 for Cloudflare's lists when a test sets
// them, and fails for everything else (the public-IP lookup included).
const bin = join(root, 'bin')
spawnSync('mkdir', ['-p', bin])
const shims = {
  docker: '#!/bin/sh\nexit 0\n',
  curl: [
    '#!/bin/sh',
    'for arg in "$@"; do',
    '  case "$arg" in',
    '    *ips-v4) [ -n "$FAKE_CF_V4" ] && printf "%s" "$FAKE_CF_V4" && exit 0 ;;',
    '    *ips-v6) [ -n "$FAKE_CF_V6" ] && printf "%s" "$FAKE_CF_V6" && exit 0 ;;',
    '  esac',
    'done',
    'exit 1',
    '',
  ].join('\n'),
}
for (const [name, body] of Object.entries(shims)) {
  writeFileSync(join(bin, name), body)
  chmodSync(join(bin, name), 0o755)
}

let runs = 0
/**
 * Runs install.sh in a new folder, answering each prompt in order. `files`
 * are written into the folder first; `env` is added to the script's env. The
 * owner's email comes first: `owner` supplies it, so the prompts that follow
 * keep the answers the caller passed.
 */
function install(answers, { files = {}, env = {}, owner = 'owner@example.com' } = {}) {
  const cwd = join(root, `run-${runs++}`)
  spawnSync('mkdir', ['-p', cwd])
  for (const [name, body] of Object.entries(files)) writeFileSync(join(cwd, name), body)
  const result = spawnSync('bash', [script], {
    cwd,
    input: [owner, ...answers].join('\n') + '\n'.repeat(12),
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env },
    encoding: 'utf8',
  })
  const read = (name) =>
    existsSync(join(cwd, name)) ? readFileSync(join(cwd, name), 'utf8') : null
  return {
    cwd,
    status: result.status,
    output: result.stdout + result.stderr,
    env: read('.env'),
    caddyfile: read('Caddyfile'),
    compose: read('docker-compose.yml'),
  }
}

for (const [url, portAnswer, authUrl, listen, published] of [
  ['http://localhost:8080', '', 'http://localhost:8080', ':8080 {', '"8080:8080"'],
  ['http://localhost:9000', '', 'http://localhost:9000', ':9000 {', '"9000:9000"'],
  ['http://192.168.1.5:8094', '', 'http://192.168.1.5:8094', ':8094 {', '"8094:8094"'],
  ['http://LOCALHOST:8080', '', 'http://localhost:8080', ':8080 {', '"8080:8080"'],
  ['http://localhost', '', 'http://localhost', ':80 {', '"80:80"'],
  ['http://[::1]:8080', '', 'http://\\[::1\\]:8080', ':8080 {', '"8080:8080"'],
  ['http://localhost:8080', '9001', 'http://localhost:9001', ':9001 {', '"9001:9001"'],
]) {
  test(`${url} with port answer "${portAnswer}" serves on ${authUrl}`, () => {
    const run = install([url, portAnswer])
    assert.equal(run.status, 0, run.output)
    assert.match(run.env, new RegExp(`^BETTER_AUTH_URL=${authUrl}$`, 'm'))
    assert.ok(run.caddyfile.startsWith(listen), run.caddyfile)
    assert.ok(run.compose.includes(published), run.compose)
    assert.match(run.output, new RegExp(`running at ${authUrl}$`, 'm'))
  })
}

test('a domain with SSL gets its own site block and ports 80 and 443', () => {
  const run = install(['https://example.com', 'y'])
  assert.equal(run.status, 0, run.output)
  assert.match(run.env, /^BETTER_AUTH_URL=https:\/\/example\.com$/m)
  assert.ok(run.caddyfile.startsWith('example.com {'), run.caddyfile)
  assert.ok(run.compose.includes('"443:443"'))
})

test('a host that starts with a digit is still a domain', () => {
  const run = install(['https://1password.example.com', 'n'])
  assert.equal(run.status, 0, run.output)
  // Only the domain-without-SSL branch fetches Cloudflare's ranges.
  assert.match(run.output, /could not fetch Cloudflare's IP ranges/)
  assert.match(run.env, /^BETTER_AUTH_URL=https:\/\/1password\.example\.com$/m)
  assert.match(run.caddyfile, /^:80 \{/m)
})

test.describe('refused URLs write nothing', () => {
  for (const [url, reason] of [
    ['example.com', /must start with http:\/\/ or https:\/\//],
    ['https://localhost:8080', /use http:\/\//],
    ['https://192.168.1.5', /use http:\/\//],
    ['https://example.com:8443', /leave the port off/],
    ['https://example.com/app', /without a path/],
    ['http://localhost:80x', /could not read a host and port/],
  ]) {
    test(url, () => {
      const run = install([url])
      assert.equal(run.status, 1)
      assert.match(run.output, reason)
      assert.equal(run.env, null)
    })
  }
})

test('.env is readable by its owner only and every compose has the healthcheck', () => {
  for (const answers of [
    ['http://localhost:8080'],
    ['https://example.com', 'y'],
    ['https://example.com', 'n'],
  ]) {
    const run = install(answers)
    assert.equal(run.status, 0, run.output)
    assert.equal(statSync(join(run.cwd, '.env')).mode & 0o777, 0o600)
    assert.match(run.compose, /image: ghcr\.io\/awaitstep\/awaitstep:latest$/m)
    assert.ok(
      run.compose.includes('test: ["CMD", "curl", "-fsS", "http://localhost:8080/api/health"]'),
    )
    assert.doesNotMatch(run.env, /ENABLE_LOCAL_DEV/)
  }
})

test.describe('an existing install is never overwritten', () => {
  for (const name of ['.env', 'docker-compose.yml', 'Caddyfile']) {
    test(`refuses when ${name} exists and leaves it as it was`, () => {
      const run = install(['http://localhost:8080'], { files: { [name]: 'KEEP=1\n' } })
      assert.equal(run.status, 1)
      assert.match(run.output, new RegExp(`${name.replace('.', '\\.')} already exists`))
      assert.match(run.output, /stored credentials\s+could no longer be decrypted/)
      assert.equal(readFileSync(join(run.cwd, name), 'utf8'), 'KEEP=1\n')
      for (const other of ['.env', 'docker-compose.yml', 'Caddyfile'].filter((n) => n !== name)) {
        assert.equal(existsSync(join(run.cwd, other)), false, other)
      }
    })
  }
})

test('secrets are single-quoted so $, # and spaces reach the container as typed', () => {
  const db = 'postgresql://u:p$w#1 x@db:5432/awaitstep'
  const run = install(['http://localhost:8080', '', db, 're_$key', 'gh-id', 'gh$secret'])
  assert.equal(run.status, 0, run.output)
  assert.ok(run.env.includes(`DATABASE_URL='${db}'\n`), run.env)
  assert.ok(run.env.includes("RESEND_API_KEY='re_$key'\n"))
  assert.ok(run.env.includes("GITHUB_CLIENT_SECRET='gh$secret'\n"))
  assert.ok(run.env.includes("GOOGLE_CLIENT_SECRET=''\n"))
})

test('a value with a single quote is refused before anything is written', () => {
  const run = install(['http://localhost:8080', '', "postgresql://u:it's@db/a"])
  assert.equal(run.status, 1)
  assert.match(run.output, /DATABASE_URL contains a single quote/)
  assert.equal(run.env, null)
})

test('a value ending in a backslash is refused before anything is written', () => {
  const run = install(['http://localhost:8080'], { owner: 'you@example.com\\' })
  assert.equal(run.status, 1)
  assert.match(run.output, /INSTANCE_OWNER_EMAIL ends with a backslash/)
  assert.equal(run.env, null)
})

test('a backslash inside a value is written as typed', () => {
  const run = install(['http://localhost:8080', '', 'postgresql://u:p\\ss@db/a'])
  assert.equal(run.status, 0, run.output)
  assert.ok(run.env.includes("DATABASE_URL='postgresql://u:p\\ss@db/a'\n"), run.env)
})

test('writes INSTANCE_OWNER_EMAIL from the owner prompt', () => {
  const run = install(['http://localhost:8080'], { owner: 'you@example.com' })
  assert.equal(run.status, 0, run.output)
  assert.ok(run.env.includes("INSTANCE_OWNER_EMAIL='you@example.com'\n"), run.env)
})

test('asks for the owner again until the answer is an email address', () => {
  const run = install(['http://localhost:8080'], { owner: 'not-an-email\n\nyou@example.com' })
  assert.equal(run.status, 0, run.output)
  assert.equal(run.output.match(/Enter an email address/g)?.length, 2, run.output)
  assert.ok(run.env.includes("INSTANCE_OWNER_EMAIL='you@example.com'\n"), run.env)
  assert.ok(run.env.includes('BETTER_AUTH_URL=http://localhost:8080\n'), run.env)
})

test('an owner email with a single quote is refused before anything is written', () => {
  const run = install(['http://localhost:8080'], { owner: "o'connor@example.com" })
  assert.equal(run.status, 1)
  assert.match(run.output, /INSTANCE_OWNER_EMAIL contains a single quote/)
  assert.equal(run.env, null)
})

test("Cloudflare's ranges are written to trusted_proxies when every line is a CIDR", () => {
  const run = install(['https://workflows.example.com', 'n'], {
    env: { FAKE_CF_V4: '173.245.48.0/20\n103.21.244.0/22\n', FAKE_CF_V6: '2400:cb00::/32\n' },
  })
  assert.equal(run.status, 0, run.output)
  assert.match(
    run.caddyfile,
    /trusted_proxies static 173\.245\.48\.0\/20 103\.21\.244\.0\/22 2400:cb00::\/32\n/,
  )
  assert.match(run.output, /hop from Cloudflare to this\s+server is not encrypted/)
})

test('a Cloudflare list that is not all CIDRs stops the install with nothing written', () => {
  const run = install(['https://workflows.example.com', 'n'], {
    env: { FAKE_CF_V4: '<html>blocked</html>\n', FAKE_CF_V6: '2400:cb00::/32\n' },
  })
  assert.equal(run.status, 1)
  assert.match(run.output, /not an IP range/)
  assert.equal(run.env, null)
  assert.equal(run.caddyfile, null)
})
