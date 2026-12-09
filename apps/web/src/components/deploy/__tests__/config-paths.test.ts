import { describe, it, expect } from 'vitest'
import { buildDefaults, isVisible, readPath, writePath, type DefaultsByPath } from '../config-paths'

const OBSERVABILITY_DEFAULT_OBJECT = {
  enabled: false,
  head_sampling_rate: 1,
  logs: { enabled: true, head_sampling_rate: 1, persist: true, invocation_logs: true },
  traces: { enabled: true, persist: true, head_sampling_rate: 1 },
}

const SCHEMA = {
  groups: [
    {
      fields: [
        {
          path: 'observability',
          defaultObject: OBSERVABILITY_DEFAULT_OBJECT,
        },
        {
          path: 'observability.logs.persist',
          visibleWhen: { path: 'observability', truthy: true as const },
        },
        {
          path: 'logpush',
        },
      ],
    },
  ],
}

const DEFAULTS: DefaultsByPath = buildDefaults(SCHEMA)

describe('buildDefaults', () => {
  it('collects defaultObject hints keyed by field path', () => {
    expect(DEFAULTS.get('observability')).toBe(OBSERVABILITY_DEFAULT_OBJECT)
    expect(DEFAULTS.get('logpush')).toBeUndefined()
  })
})

describe('readPath', () => {
  it.each([
    [
      'a nested object value',
      { observability: { logs: { persist: false } } },
      'observability.logs.persist',
      false,
    ],
    [
      'a boolean-true parent expanded through its defaults',
      { observability: true },
      'observability.logs.persist',
      true,
    ],
    ['a boolean-false parent', { observability: false }, 'observability.logs.persist', undefined],
    ['a boolean parent with no defaults entry', { unknown: true }, 'unknown.deeper', undefined],
  ])('reads %s', (_name, config, path, expected) => {
    expect(readPath(config, path, DEFAULTS)).toBe(expected)
  })
})

describe('writePath', () => {
  it('writes a top-level scalar without mutating input', () => {
    const input = { workersDev: true }
    const out = writePath(input, 'workersDev', false, DEFAULTS)
    expect(out).toEqual({ workersDev: false })
    expect(input.workersDev).toBe(true)
  })

  it('materializes a boolean-true parent before writing a sub-field, preserving sibling defaults', () => {
    const out = writePath({ observability: true }, 'observability.logs.persist', false, DEFAULTS)
    expect(out).toEqual({
      observability: {
        enabled: false,
        head_sampling_rate: 1,
        logs: { enabled: true, head_sampling_rate: 1, persist: false, invocation_logs: true },
        traces: { enabled: true, persist: true, head_sampling_rate: 1 },
      },
    })
  })

  it('merges into an existing object parent without clobbering siblings or sharing references', () => {
    const original = { observability: { logs: { enabled: true, persist: true } } }
    const out = writePath(original, 'observability.logs.persist', false, DEFAULTS) as {
      observability: { logs: { enabled: boolean; persist: boolean } }
    }
    expect(out).toEqual({ observability: { logs: { enabled: true, persist: false } } })
    expect(out.observability.logs).not.toBe(original.observability.logs)
    expect(original.observability.logs.persist).toBe(true)
  })

  it('writes through a deep path starting from an empty config', () => {
    const out = writePath({}, 'observability.logs.persist', false, DEFAULTS)
    expect(out).toEqual({ observability: { logs: { persist: false } } })
  })
})

describe('isVisible', () => {
  const field = {
    path: 'observability.logs.persist',
    visibleWhen: { path: 'observability', truthy: true as const },
  }

  it.each([
    ['has no predicate', { path: 'logpush' }, {}, true],
    ['the gated path is boolean true', field, { observability: true }, true],
    [
      'the gated path is a non-empty object',
      field,
      { observability: { logs: { persist: false } } },
      true,
    ],
    ['the gated path is boolean false', field, { observability: false }, false],
    ['the gated path is undefined', field, {}, false],
  ])('a field is shown or hidden when it %s', (_name, f, config, expected) => {
    expect(isVisible(f, config, DEFAULTS)).toBe(expected)
  })
})
