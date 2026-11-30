import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { matchesGlob } from 'node:path'

// Docker anchors .dockerignore patterns at the context root: `*.db` misses
// apps/api/awaitstep.db. Local secrets and databases live in app folders, so
// they need `**/` to stay out of the build context.
const patterns = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))

const ignored = (path) => patterns.some((pattern) => matchesGlob(path, pattern))

for (const path of [
  'apps/api/.dev-auth-secret',
  'apps/api/.dev-auth-secret.draft-1a2b',
  'apps/api/awaitstep.db',
  'apps/api/awaitstep.db-wal',
  'apps/api/awaitstep.db-shm',
  'apps/api/.dev.vars',
  'apps/web/.dev.vars',
  'apps/api/.env',
  '.env',
]) {
  test(`keeps ${path} out of the Docker build context`, () => {
    assert.ok(ignored(path), `${path} is not matched by .dockerignore`)
  })
}
