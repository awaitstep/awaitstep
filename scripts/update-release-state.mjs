import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const [version, previousStable = '', ...betaTags] = process.argv.slice(2)

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`expected a stable version like 2.0.0, got '${version}'`)
}

const root = resolve(import.meta.dirname, '..')

function readJson(path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'))
}

function writeJson(path, value) {
  writeFileSync(resolve(root, path), `${JSON.stringify(value, null, 2)}\n`)
}

const config = readJson('release-please-config.json')
const extraFiles = config.packages?.['.']?.['extra-files'] ?? []
const packagePaths = new Set(['package.json', ...extraFiles])

for (const path of packagePaths) {
  const packageJson = readJson(path)
  if (typeof packageJson.version !== 'string') {
    throw new Error(`${path} has no version to update`)
  }
  packageJson.version = version
  writeJson(path, packageJson)
}

const manifest = readJson('.release-please-manifest.json')
if (Object.keys(manifest).length !== 1 || !('.' in manifest)) {
  throw new Error('expected .release-please-manifest.json to track only the root package')
}
manifest['.'] = version
writeJson('.release-please-manifest.json', manifest)

const changelogFile = resolve(root, 'CHANGELOG.md')
const changelog = readFileSync(changelogFile, 'utf8')
const heading = `## [${version}]`
let addedChangelog = false

if (!changelog.split('\n').some((line) => line.startsWith(heading))) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'awaitstep/awaitstep'
  const base = `https://github.com/${repo}`
  const previous = previousStable.startsWith('v') ? previousStable : `v${previousStable}`
  const date = new Date().toISOString().slice(0, 10)
  const title = previousStable
    ? `## [${version}](${base}/compare/${previous}...v${version}) (${date})`
    : `## [${version}] - ${date}`
  const links = betaTags.map((tag) => `[${tag.replace(/^v/, '')}](${base}/releases/tag/${tag})`)
  const body =
    links.length > 0
      ? `Built from the beta releases: ${links.join(', ')}.`
      : `See the [release notes](${base}/releases/tag/v${version}) for the changes in this release.`

  const lines = changelog.split('\n')
  const index = lines.findIndex((line) => line.startsWith('## ['))
  const entry = [title, '', body, '']

  if (index === -1) {
    if (lines[lines.length - 1] === '') lines.pop()
    lines.push('', ...entry)
  } else {
    lines.splice(index, 0, ...entry)
  }

  writeFileSync(changelogFile, lines.join('\n'))
  addedChangelog = true
}

process.stdout.write(
  `Set package versions to ${version}${addedChangelog ? ' and added its changelog entry' : ''}\n`,
)
