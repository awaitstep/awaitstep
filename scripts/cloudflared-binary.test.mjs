import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CLOUDFLARED_FILES,
  CLOUDFLARED_VERSION,
  cloudflaredFile,
  cloudflaredPath,
  ensureCloudflared,
} from './cloudflared-binary.mjs'

const hex = (bytes) => createHash('sha256').update(bytes).digest('hex')
const BINARY = Buffer.from('#!/bin/sh\necho cloudflared\n')

/** A fetch that answers every URL with `bytes`, and counts and records the calls. */
function fakeFetch(bytes, { url } = {}) {
  const calls = []
  const impl = async (requested) => {
    calls.push(requested)
    return { ok: true, status: 200, url: url ?? requested, body: [bytes] }
  }
  return { impl, calls }
}

async function withRoot(run) {
  const root = await mkdtemp(join(tmpdir(), 'awaitstep-cloudflared-'))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('every pinned file names a release file and full SHA-256 hashes', () => {
  assert.match(CLOUDFLARED_VERSION, /^\d{4}\.\d{1,2}\.\d+$/)
  for (const [platform, file] of Object.entries(CLOUDFLARED_FILES)) {
    assert.match(file.asset, /^cloudflared-/, platform)
    assert.match(file.sha256, /^[0-9a-f]{64}$/, platform)
    assert.equal(file.asset.endsWith('.tgz'), file.archiveSha256 !== undefined, platform)
    if (file.archiveSha256) assert.match(file.archiveSha256, /^[0-9a-f]{64}$/, platform)
  }
  assert.equal(cloudflaredFile('plan9', 'x64'), null)
})

test('a plain binary is downloaded from the pinned release, checked, and kept', async () => {
  await withRoot(async (root) => {
    const files = { 'linux-x64': { asset: 'cloudflared-linux-amd64', sha256: hex(BINARY) } }
    const { impl, calls } = fakeFetch(BINARY)
    const path = await ensureCloudflared({
      root,
      fetchImpl: impl,
      platform: 'linux',
      arch: 'x64',
      files,
    })
    assert.equal(path, cloudflaredPath(root, 'linux'))
    assert.deepEqual(await readFile(path), BINARY)
    assert.deepEqual(calls, [
      `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-amd64`,
    ])
    // Kept and checked again: no second download.
    await ensureCloudflared({ root, fetchImpl: impl, platform: 'linux', arch: 'x64', files })
    assert.equal(calls.length, 1)
  })
})

test('a download that doesn’t match its pinned hash is never kept', async () => {
  await withRoot(async (root) => {
    const files = { 'linux-x64': { asset: 'cloudflared-linux-amd64', sha256: hex(BINARY) } }
    const { impl } = fakeFetch(Buffer.from('something else'))
    await assert.rejects(
      ensureCloudflared({ root, fetchImpl: impl, platform: 'linux', arch: 'x64', files }),
      /pinned hash/,
    )
    assert.equal(existsSync(cloudflaredPath(root, 'linux')), false)
  })
})

test('a kept binary changed since it was checked is downloaded again', async () => {
  await withRoot(async (root) => {
    const files = { 'linux-x64': { asset: 'cloudflared-linux-amd64', sha256: hex(BINARY) } }
    const { impl, calls } = fakeFetch(BINARY)
    const path = await ensureCloudflared({
      root,
      fetchImpl: impl,
      platform: 'linux',
      arch: 'x64',
      files,
    })
    await writeFile(path, 'tampered')
    await ensureCloudflared({ root, fetchImpl: impl, platform: 'linux', arch: 'x64', files })
    assert.equal(calls.length, 2)
    assert.deepEqual(await readFile(path), BINARY)
  })
})

test('an archive is checked, then the binary inside it', async () => {
  await withRoot(async (root) => {
    const build = join(root, 'build')
    await mkdir(build)
    await writeFile(join(build, 'cloudflared'), BINARY)
    spawnSync('tar', ['-czf', 'release.tgz', 'cloudflared'], { cwd: build })
    const archive = await readFile(join(build, 'release.tgz'))
    const pins = (binarySha) => ({
      'darwin-arm64': {
        asset: 'cloudflared-darwin-arm64.tgz',
        archiveSha256: hex(archive),
        sha256: binarySha,
      },
    })
    const options = { root, platform: 'darwin', arch: 'arm64' }

    await assert.rejects(
      ensureCloudflared({
        ...options,
        fetchImpl: fakeFetch(archive).impl,
        files: pins('0'.repeat(64)),
      }),
      /binary doesn’t match/,
    )
    const path = await ensureCloudflared({
      ...options,
      fetchImpl: fakeFetch(archive).impl,
      files: pins(hex(BINARY)),
    })
    assert.deepEqual(await readFile(path), BINARY)
  })
})

test('a download that leaves https is refused', async () => {
  await withRoot(async (root) => {
    const files = { 'linux-x64': { asset: 'cloudflared-linux-amd64', sha256: hex(BINARY) } }
    const { impl } = fakeFetch(BINARY, { url: 'http://example.test/cloudflared' })
    await assert.rejects(
      ensureCloudflared({ root, fetchImpl: impl, platform: 'linux', arch: 'x64', files }),
      /left https/,
    )
  })
})
