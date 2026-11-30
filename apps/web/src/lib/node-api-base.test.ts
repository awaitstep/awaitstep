import { describe, expect, it } from 'vitest'
import { nodeApiBase } from './node-api-base'

describe('nodeApiBase', () => {
  it.each([
    [{}, 'http://localhost:8080'],
    [{ PORT: '9090' }, 'http://localhost:9090'],
    [{ PORT: '10000', API_PORT: '8080' }, 'http://localhost:8080'],
    [{ API_URL: 'http://api:8080', API_PORT: '7070' }, 'http://api:8080'],
    [{ API_URL: '', API_PORT: '7070' }, 'http://localhost:7070'],
  ])('%o → %s', (env, base) => {
    expect(nodeApiBase(env)).toBe(base)
  })
})
