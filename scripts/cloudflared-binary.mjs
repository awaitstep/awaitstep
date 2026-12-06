// The cloudflared binary the dev tunnel runs: one pinned release, checked
// against SHA-256 hashes kept here before it is ever run, and again on every
// start. Never "latest", never a file nobody checked.
//
// To move to a newer release: take the hashes from its release notes
// (github.com/cloudflare/cloudflared/releases, "SHA256 Checksums"; for macOS
// they are the binary's inside the .tgz) and the .tgz digests from the
// release's assets (`gh api repos/cloudflare/cloudflared/releases/tags/<v>
// --jq '.assets[] | "\(.name) \(.digest)"'`).

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const CLOUDFLARED_VERSION = '2026.12.0'

/**
 * Per `${process.platform}-${process.arch}`: the release file, the binary's
 * SHA-256, and for an archive the archive's own SHA-256.
 */
export const CLOUDFLARED_FILES = {
  'darwin-arm64': {
    asset: 'cloudflared-darwin-arm64.tgz',
    archiveSha256: '898c3fbb9660b56c1badc03e9cb978e9c503c206dc9ce611126da681de726d60',
    sha256: '95b34a85e06aa1d11e3b62fc305fa41078f33db0774f9c6ef5a298f52b1ba9dc',
  },
  'darwin-x64': {
    asset: 'cloudflared-darwin-amd64.tgz',
    archiveSha256: '09d1bf18ac1659e14d008e4111be2e312b0227173ace39f96219c8e1fa3bf5a7',
    sha256: '0a36e20797f48bf8db09baa95a99a5f1293ebdc027b46ad9bc82b3166e0d791b',
  },
  'linux-x64': {
    asset: 'cloudflared-linux-amd64',
    sha256: '55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef',
  },
  'linux-arm64': {
    asset: 'cloudflared-linux-arm64',
    sha256: '113022beb797eb4bb1fa4a32f451aac7ea013dbfad1a55ee22b59c424bf2d373',
  },
  'linux-arm': {
    asset: 'cloudflared-linux-arm',
    sha256: 'df03c66aee487f6b4e51329ae170eb1179ccfd967bf0bca9e992966bc36a04a0',
  },
  'linux-ia32': {
    asset: 'cloudflared-linux-386',
    sha256: '91f85383f7e22e59c0dd0ff6cbb5063bb4784c34cb9905c4aa5b76cd82205a7c',
  },
  'win32-x64': {
    asset: 'cloudflared-windows-amd64.exe',
    sha256: 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba',
  },
  'win32-ia32': {
    asset: 'cloudflared-windows-386.exe',
    sha256: '77b5d4ca359c6672b8a4904777cdb073f868cad23c52d5bedf7d245ed545e7c4',
  },
}

/** No release file is anywhere near this large; a longer answer is refused. */
export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024

const RELEASE_BASE = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/`

/** The release file for this machine, or null when there is none. */
export function cloudflaredFile(
  platform = process.platform,
  arch = process.arch,
  files = CLOUDFLARED_FILES,
) {
  return files[`${platform}-${arch}`] ?? null
}

/** Where the checked binary is kept: under node_modules, so never committed. */
export function cloudflaredPath(root, platform = process.platform) {
  const name = platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
  return join(root, 'node_modules', '.cache', 'awaitstep-cloudflared', CLOUDFLARED_VERSION, name)
}

/** The SHA-256 of a file, as hex. */
export function sha256Of(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
  })
}

async function download(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`the download answered ${response.status}`)
  if (!new URL(response.url || url).protocol.startsWith('https')) {
    throw new Error('the download left https')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > MAX_DOWNLOAD_BYTES) throw new Error('the download is too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

const hex = (bytes) => createHash('sha256').update(bytes).digest('hex')

/**
 * The path of a checked cloudflared: the pinned release, downloaded once and
 * checked before every use. Throws with a reason when there is none to run.
 */
export async function ensureCloudflared({
  root,
  log = () => {},
  fetchImpl = fetch,
  platform = process.platform,
  arch = process.arch,
  files = CLOUDFLARED_FILES,
}) {
  const file = cloudflaredFile(platform, arch, files)
  if (!file) throw new Error(`no cloudflared release for ${platform}-${arch}`)
  const target = cloudflaredPath(root, platform)
  if (existsSync(target)) {
    if ((await sha256Of(target)) === file.sha256) return target
    log('The cloudflared kept here doesn’t match its pinned hash: downloading it again.')
    await rm(target, { force: true })
  }

  log(`Downloading cloudflared ${CLOUDFLARED_VERSION}, once…`)
  const bytes = await download(RELEASE_BASE + file.asset, fetchImpl)
  const expected = file.archiveSha256 ?? file.sha256
  if (hex(bytes) !== expected) throw new Error('the download doesn’t match its pinned hash')

  await mkdir(dirname(target), { recursive: true })
  const work = await mkdtemp(join(dirname(target), 'download-'))
  try {
    let binary = join(work, 'binary')
    if (file.archiveSha256) {
      await writeFile(join(work, 'release.tgz'), bytes)
      const unpacked = spawnSync('tar', ['-xzf', 'release.tgz', 'cloudflared'], { cwd: work })
      if (unpacked.status !== 0) throw new Error('the archive could not be unpacked')
      binary = join(work, 'cloudflared')
    } else {
      await writeFile(binary, bytes)
    }
    if ((await sha256Of(binary)) !== file.sha256) {
      throw new Error('the binary doesn’t match its pinned hash')
    }
    await chmod(binary, 0o755)
    await rename(binary, target)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  return target
}
