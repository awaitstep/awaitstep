import { describe, it, expect } from 'vitest'
import {
  bindDefaultExport,
  buildWorkerSource,
  parseQuickTestArgs,
  parseStepModule,
  quickTestRefusal,
  seedEnv,
  seedInputs,
  SERIALIZER_SOURCE,
  isStepModulePath,
  unresolvableImports,
  unrunnableReason,
} from '../ide/quick-test'

/** The shape `emitStepModule` generates, which is what quick test runs. */
const GENERATED = `/** Step "Fetch user" — generated from the workflow node. */
export default async function fetchUser_step({ env, event, inputs, step }) {
  const { lookup, config } = inputs;
  return { id: lookup.id };
}
`

describe('isStepModulePath', () => {
  it('accepts a step’s own file and rejects every other path, a template node’s generated module included', () => {
    expect(isStepModulePath('steps/fetch-user.ts')).toBe(true)
    expect(isStepModulePath('steps/k3j9x_a1b2c3.ts')).toBe(true)
    for (const path of [
      'worker.ts',
      'handlers/fetch.ts',
      'nodes/fetchUser.ts',
      'steps/deep/nested.ts',
      'lib/steps/thing.ts',
      'steps/thing.json',
    ]) {
      expect(isStepModulePath(path)).toBe(false)
    }
  })
})

describe('parseStepModule', () => {
  const fn = (body: string, args = '{ inputs }') =>
    `export default async function a_step(${args}) {\n  ${body}\n}\n`

  it.each([
    ['the generated shape', GENERATED, ['lookup', 'config']],
    ['no destructuring', fn('return 1;', '{ env }'), []],
    [
      'inputs.x members',
      fn('return inputs.user.id + inputs["raw"];', '{ env, event, inputs, ctx }'),
      ['user', 'raw'],
    ],
    ['a default value', fn('const { limit = 10, page } = inputs;'), ['limit', 'page']],
    [
      'the key of a nested destructuring, not the inner name',
      fn('const { user: { id }, raw } = inputs;'),
      ['user', 'raw'],
    ],
    ['the key of a rename', fn('const { a: renamed } = inputs;'), ['a']],
    [
      'only inputs, not another object',
      fn('const { KEY } = env;\n  const { a } = inputs;', '{ env, inputs }'),
      ['a'],
    ],
  ])('reads the names the body takes from inputs: %s', (_name, source, expected) => {
    expect(parseStepModule(source).inputNames).toEqual(expected)
  })

  it('sees the default export', () => {
    expect(parseStepModule(GENERATED).hasDefaultExport).toBe(true)
    expect(parseStepModule('export function other() {}').hasDefaultExport).toBe(false)
  })
})

describe('unresolvableImports', () => {
  // Run against transpiled output, so these are JavaScript, not TypeScript.
  it.each([
    ['a static import', `import { z } from 'zod';\n`, ['zod']],
    ['a bare import', `import '#app/polyfill';\n`, ['#app/polyfill']],
    ['a multi-line import', `import {\n  a,\n  b,\n} from 'zod';\n`, ['zod']],
    [
      'a dynamic import, which would fail confusingly inside the worker',
      'const m = await import("zod");\n',
      ['a dynamic import()'],
    ],
    [
      'the word inside a string (errs toward refusing)',
      'const msg = "run import(\'x\')";\n',
      ['a dynamic import()'],
    ],
    [
      'nothing in output the transpiler has already stripped',
      'const a = 1;\nexport default async function f() {}\n',
      [],
    ],
  ])('finds %s', (_name, source, expected) => {
    expect(unresolvableImports(source)).toEqual(expected)
  })
})

describe('unrunnableReason', () => {
  // Transpiled output, so JavaScript — which is the point: everything that
  // was only a type is already gone by here.
  it('passes a script with only its default export left to run', () => {
    expect(unrunnableReason('const a = 1;\nexport default async function f() {}\n')).toBeNull()
  })

  it('names an import it cannot resolve', () => {
    const reason = unrunnableReason(
      `import { z } from 'zod';\nexport default async function f() {}\n`,
    )
    expect(reason).toContain('zod')
    expect(reason).toMatch(/test session/)
  })

  it('refuses an export besides the default', () => {
    // Only the default is rewritten into a binding; anything else is still
    // an `export` statement, which a classic worker refuses to parse.
    expect(unrunnableReason('export const config = { retries: 2 };\n')).toMatch(
      /exports more than its default/i,
    )
    expect(unrunnableReason('export { helper };\n')).toMatch(/exports more than its default/i)
  })
})

describe('quickTestRefusal', () => {
  it('allows a generated module, and one with imports, which are judged after transpiling', () => {
    expect(quickTestRefusal(parseStepModule(GENERATED))).toBeNull()
    const source = `import type { User } from '#app/types'\n${GENERATED}`
    expect(quickTestRefusal(parseStepModule(source))).toBeNull()
  })

  it('refuses a module with nothing to run', () => {
    expect(quickTestRefusal(parseStepModule('export function other() {}'))).toMatch(
      /no default export/i,
    )
  })
})

describe('parseQuickTestArgs', () => {
  it('parses all three fields, and treats an empty one as an empty object', () => {
    expect(
      parseQuickTestArgs({
        inputs: '{"a":1}',
        env: '{"API_URL":"x"}',
        event: '{"payload":{}}',
      }),
    ).toEqual({
      ok: true,
      args: { inputs: { a: 1 }, env: { API_URL: 'x' }, event: { payload: {} } },
    })
    expect(parseQuickTestArgs({ inputs: '', env: '   ', event: '' })).toEqual({
      ok: true,
      args: { inputs: {}, env: {}, event: {} },
    })
  })

  it.each([
    [
      'names the field that is not valid JSON',
      { inputs: '{"a":1}', env: '{nope', event: '{}' },
      'env',
    ],
    [
      'reports the first bad field rather than the last',
      { inputs: 'oops', env: 'also oops', event: '{}' },
      'inputs',
    ],
  ])('%s', (_name, args, field) => {
    expect(parseQuickTestArgs(args)).toEqual({ ok: false, field })
  })
})

describe('seedInputs', () => {
  it('puts the expected shape on screen', () => {
    expect(seedInputs(['a', 'b'])).toEqual({ a: null, b: null })
  })
})

describe('seedEnv', () => {
  // A secret's stored value is deliberately not seeded: it would land in a
  // textarea for a scratchpad run most steps do not need it for. A
  // {{global.env.X}} reference is resolved when the workflow is prepared, so
  // seeding the literal would hand the step a string of braces.
  it.each([
    [
      'carries plain variables through',
      'API_URL',
      'https://example.test',
      { API_URL: 'https://example.test' },
    ],
    ['strips the secret prefix and blanks the value', 'SECRET_TOKEN', 'sk-live-123', { TOKEN: '' }],
    [
      'blanks a reference to a project variable',
      'API_URL',
      '{{global.env.API_URL}}',
      { API_URL: '' },
    ],
    [
      'keeps a value that merely mentions braces',
      'TEMPLATE',
      'hello {{name}}',
      { TEMPLATE: 'hello {{name}}' },
    ],
  ])('%s', (_name, name, value, expected) => {
    expect(seedEnv([{ name, value }])).toEqual(expected)
  })
})

describe('bindDefaultExport', () => {
  it('turns the default export into a callable binding', () => {
    const bound = bindDefaultExport(GENERATED)
    expect(bound).toContain('const __awaitstep_step = async function fetchUser_step(')
    expect(bound).not.toMatch(/^export\s+default/m)
  })

  it('handles a default export that is not a function declaration', () => {
    expect(bindDefaultExport('export default async ({ inputs }) => inputs\n')).toBe(
      'const __awaitstep_step = async ({ inputs }) => inputs\n',
    )
  })

  it('leaves a later occurrence of the words alone', () => {
    // Only the real default export is rewritten; the same words inside the
    // body are the body's business.
    const source = 'export default function a() {\n  return "export default x";\n}\n'
    const bound = bindDefaultExport(source)
    expect(bound.match(/const __awaitstep_step/g)).toHaveLength(1)
    expect(bound).toContain('return "export default x";')
  })
})

describe('the worker serializer', () => {
  // Built from the same source the worker runs, so these assert the real
  // thing rather than a re-implementation of it.
  const json = new Function(`${SERIALIZER_SOURCE}; return __awaitstep_json`)() as (
    v: unknown,
  ) => string

  it('writes a shared object twice, because sharing is not a cycle', () => {
    // A visited-set marks the second one "[Circular]" and loses real data —
    // which is exactly what the first version did.
    const shared = { id: 1 }
    expect(JSON.parse(json({ a: shared, b: shared }))).toEqual({ a: { id: 1 }, b: { id: 1 } })
  })

  it('marks a real cycle rather than overflowing the stack', () => {
    const cyclic: Record<string, unknown> = { name: 'root' }
    cyclic['self'] = cyclic
    expect(JSON.parse(json(cyclic))).toEqual({ name: 'root', self: '[Circular]' })
  })

  it('names functions instead of dropping them', () => {
    expect(json({ run: function named() {} })).toContain('[Function named]')
  })

  it('keeps an error readable', () => {
    const written = JSON.parse(json({ err: new TypeError('bad') })) as {
      err: { name: string; message: string }
    }
    expect(written.err.name).toBe('TypeError')
    expect(written.err.message).toBe('bad')
  })

  it('still catches a cycle that follows an error', () => {
    // The error is replaced by a plain object, and that replacement is what
    // gets walked next — if it is not the one on the ancestor chain, the
    // next unwind empties the stack and the cycle below throws.
    const value: Record<string, unknown> = { err: new TypeError('bad'), nested: {} }
    ;(value['nested'] as Record<string, unknown>)['parent'] = value

    const written = JSON.parse(json(value)) as { nested: { parent: string } }

    expect(written.nested.parent).toBe('[Circular]')
  })

  it('still catches a cycle inside the error branch itself', () => {
    const err = new TypeError('bad') as TypeError & { self?: unknown }
    err.self = err
    expect(() => JSON.parse(json({ err }))).not.toThrow()
  })

  it('writes a bigint, which JSON alone throws on', () => {
    expect(json({ n: 10n })).toContain('"10n"')
  })
})

describe('buildWorkerSource', () => {
  it('leaves no export statement, so it can run as a classic worker', () => {
    expect(buildWorkerSource(GENERATED)).not.toMatch(/^export\b/m)
  })

  it('calls the step with the arguments the generated shape expects', () => {
    const source = buildWorkerSource(GENERATED)
    expect(source).toContain('__awaitstep_step({')
    for (const key of ['env:', 'event:', 'inputs:', 'step:', 'ctx:']) {
      expect(source).toContain(key)
    }
    expect(source).toContain('{ attempt: 1 }')
  })

  it('stubs the step object rather than leaving it undefined', () => {
    // A body that nests step.do must still run; inline mode had `step`
    // lexically in scope, so the module shape forwards it.
    const source = buildWorkerSource(GENERATED)
    expect(source).toContain('do: async function')
    expect(source).toContain('sleep: async function')
    expect(source).toContain('waitForEvent')
    // Nested step calls receive an attempt, as the real callback does.
    expect(source).toContain('return await fn({ attempt: 1 });')
  })
})
