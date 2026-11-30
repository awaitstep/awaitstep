import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publicOrigin } from './patch-wrangler-config.mjs'

test('publicOrigin keeps a bare origin, with or without a trailing slash', () => {
  for (const [value, origin] of [
    ['https://app.example.com', 'https://app.example.com'],
    ['https://app.example.com/', 'https://app.example.com'],
    ['https://awaitstep-web.acme.workers.dev', 'https://awaitstep-web.acme.workers.dev'],
    ['http://localhost:8787', 'http://localhost:8787'],
  ]) {
    assert.equal(publicOrigin(value), origin)
  }
})

test('publicOrigin refuses anything that is not just a scheme and host', () => {
  for (const value of [
    'app.example.com',
    'https://app.example.com/dashboard',
    'ftp://x.example.com',
    'https://a.example.com?x=1',
    '',
  ]) {
    assert.throws(() => publicOrigin(value), /CF_PUBLIC_URL must be/, value)
  }
})
