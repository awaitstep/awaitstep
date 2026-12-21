import { describe, it, expect } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { GenerateInputError, createGenerationContext } from '@awaitstep/codegen'
import {
  extractTemplateBody,
  toJsLiteral,
  resolveCtxConfig,
  resolveCtxEnv,
  resolveCtxInputs,
  generateCustomNode as generateCustomNodeImpl,
} from '@awaitstep/codegen'

describe('extractTemplateBody', () => {
  it('extracts the function body from a template', () => {
    const source = `export default async function(ctx) {
  const x = 1;
  return x;
}`
    expect(extractTemplateBody(source)).toBe('const x = 1;\n  return x;')
  })

  it('handles nested braces', () => {
    const source = `export default async function(ctx) {
  if (true) {
    return { done: true };
  }
}`
    const body = extractTemplateBody(source)
    expect(body).toContain('if (true) {')
    expect(body).toContain('return { done: true };')
  })

  it('reads past a typed parameter and a return type, as a custom node’s scaffold writes them', () => {
    const source = `import type { Ctx, Output } from './ctx'

export default async function (ctx: Ctx): Promise<Output> {
  return { ok: ctx.config.flag }
}`
    expect(extractTemplateBody(source)).toBe('return { ok: ctx.config.flag }')
  })

  it('reads past a return type with braces inside its generics', () => {
    const source = `export default async function (ctx: Ctx): Promise<{ ok: boolean }> {
  return { ok: true }
}`
    expect(extractTemplateBody(source)).toBe('return { ok: true }')
  })

  it('stays linear on a template of repeated near-heads', () => {
    for (const unit of ['export default async function ():\n', 'export default async function x']) {
      const source = unit.repeat(Math.floor(512_000 / unit.length))
      const started = performance.now()
      expect(() => extractTemplateBody(source)).toThrow()
      expect(performance.now() - started).toBeLessThan(500)
    }
  })

  it('refuses a template with no default export or unmatched braces, blaming the template, not the generator', () => {
    // A node's template is input to codegen. Thrown as a plain error these
    // reached the API as a 500, so a malformed custom node read as "the
    // server is broken" instead of "this node's template is".
    expect(() => extractTemplateBody('function foo() {}')).toThrow(GenerateInputError)
    expect(() => extractTemplateBody('function foo() {}')).toThrow(
      'Template must contain an `export default async function`',
    )
    expect(() => extractTemplateBody('export default async function(ctx) { if (x) {')).toThrow(
      GenerateInputError,
    )
    expect(() => extractTemplateBody('export default async function(ctx) { if (x) {')).toThrow(
      'Unmatched braces',
    )
  })
})

describe('toJsLiteral', () => {
  it('converts strings to JSON-escaped strings', () => {
    expect(toJsLiteral('hello')).toBe('"hello"')
  })

  it('uses template literals for strings with expressions', () => {
    expect(toJsLiteral('${env.KEY}')).toBe('`${env.KEY}`')
  })

  it('converts numbers, booleans and null/undefined', () => {
    expect(toJsLiteral(42)).toBe('42')
    expect(toJsLiteral(true)).toBe('true')
    expect(toJsLiteral(null)).toBe('null')
    expect(toJsLiteral(undefined)).toBe('null')
  })

  it('converts objects/arrays to JS literals', () => {
    expect(toJsLiteral({ a: 1 })).toBe('{ "a": 1 }')
    expect(toJsLiteral([1, 2])).toBe('[1, 2]')
  })

  it('resolves env expressions in nested objects', () => {
    expect(toJsLiteral({ token: '${env.TOKEN}' })).toBe('{ "token": `${env.TOKEN}` }')
    expect(toJsLiteral({ nested: { key: '${env.KEY}' } })).toBe(
      '{ "nested": { "key": `${env.KEY}` } }',
    )
  })
})

describe('resolveCtxConfig', () => {
  it('replaces ctx.config.field with literal value', () => {
    const result = resolveCtxConfig('fetch(ctx.config.webhookUrl)', {
      webhookUrl: 'https://example.com',
    })
    expect(result).toBe('fetch("https://example.com")')
  })

  it('handles dotted paths into nested objects', () => {
    const result = resolveCtxConfig('ctx.config.auth.token', { auth: { token: 'abc' } })
    expect(result).toBe('"abc"')
  })

  it('returns null for missing values', () => {
    const result = resolveCtxConfig('ctx.config.missing', {})
    expect(result).toBe('null')
  })
})

describe('resolveCtxEnv', () => {
  it('replaces every ctx.env. with env.', () => {
    expect(resolveCtxEnv('ctx.env.A + ctx.env.B')).toBe('env.A + env.B')
  })
})

describe('resolveCtxInputs', () => {
  it('replaces ctx.inputs.field with bare code reference', () => {
    const result = resolveCtxInputs('ctx.inputs.previous_step', { previous_step: 'step_1' })
    expect(result).toBe('step_1')
  })

  it('returns null for missing values', () => {
    const result = resolveCtxInputs('ctx.inputs.missing', {})
    expect(result).toBe('null')
  })
})

describe('generateCustomNode', () => {
  // Named context replaces the old global var-name map: 'my-node' → My_Node.
  const ctx = createGenerationContext([{ id: 'my-node', name: 'My Node' }])
  const generateCustomNode = (
    node: Parameters<typeof generateCustomNodeImpl>[0],
    template: string,
    mode?: Parameters<typeof generateCustomNodeImpl>[3],
  ) => generateCustomNodeImpl(node, template, ctx, mode)

  const template = `export default async function(ctx: NodeContext<Config>) {
  const response = await fetch(ctx.config.webhookUrl, {
    method: "POST",
    headers: { "Authorization": \`Bearer \${ctx.env.API_KEY}\` },
    body: JSON.stringify(ctx.inputs.previous_step)
  });
  return response.json();
}`

  it('generates a class definition and step.do call from a template', () => {
    const node: WorkflowNode = {
      id: 'my-node',
      name: 'My Node',
      type: 'webhook-post',
      version: '1.0.0',
      provider: 'cloudflare',
      position: { x: 0, y: 0 },
      data: {
        webhookUrl: 'https://hook.example.com',
        input_previous_step: 'step_1',
      },
      config: { retries: { limit: 3, delay: '5 seconds' } },
    }

    const code = generateCustomNode(node, template)

    // Class definition
    expect(code).toContain('class WebhookPostNode {')
    expect(code).toContain('static async execute(env: Env, params: Record<string, unknown>)')
    // The template body runs as written, given the context it declares.
    expect(code).toContain('ctx.config.webhookUrl')
    expect(code).toContain('ctx.env.API_KEY')
    expect(code).toContain('ctx.inputs.previous_step')
    expect(code).toContain('})({ env, config: params, inputs: params });')

    // Step call
    expect(code).toContain('const My_Node = await flow.step("My Node (my-node)"')
    expect(code).toContain('WebhookPostNode.execute(env, {')
    expect(code).toContain('"webhookUrl": "https://hook.example.com"')
    expect(code).toContain('"previous_step": "step_1"')
  })

  it('returns the value of a node nothing reads, without declaring it', () => {
    const node: WorkflowNode = {
      id: 'my-node',
      name: 'My Node',
      type: 'webhook-post',
      version: '1.0.0',
      provider: 'cloudflare',
      position: { x: 0, y: 0 },
      data: { webhookUrl: 'https://hook.example.com' },
    }
    const unread = createGenerationContext([{ id: 'my-node', name: 'My Node' }], {
      readsOutput: () => false,
    })
    const code = generateCustomNodeImpl(node, template, unread)
    expect(code).not.toContain('const My_Node =')
    expect(code).toContain('await flow.step("My Node (my-node)"')
    expect(code).toContain('return WebhookPostNode.execute(env, {')
  })

  it('handles templates with no return in the step call', () => {
    const noReturnTemplate = `export default async function(ctx) {
  console.log(ctx.config.message);
}`
    const node: WorkflowNode = {
      id: 'my-node',
      name: 'Log',
      type: 'logger',
      version: '1.0.0',
      provider: 'cloudflare',
      position: { x: 0, y: 0 },
      data: { message: 'hello' },
    }

    const code = generateCustomNode(node, noReturnTemplate)
    expect(code).toContain('class LoggerNode {')
    expect(code).toContain('await flow.step("Log (my-node)"')
    expect(code).toContain('LoggerNode.execute(env, {')
  })

  it('includes import statements from the template', () => {
    const templateWithImport = `import { uniqueNamesGenerator, adjectives, colors, animals } from 'unique-names-generator'

export default async function(ctx) {
  const name = uniqueNamesGenerator({
    dictionaries: [adjectives, colors, animals],
    separator: ctx.config.separator,
  });
  return { name };
}`
    const node: WorkflowNode = {
      id: 'my-node',
      name: 'Generate Name',
      type: 'generate_name',
      version: '1.0.0',
      provider: 'cloudflare',
      position: { x: 0, y: 0 },
      data: { separator: '_' },
    }

    const code = generateCustomNode(node, templateWithImport)
    expect(code).toContain(
      "import { uniqueNamesGenerator, adjectives, colors, animals } from 'unique-names-generator'",
    )
    expect(code).toContain('await flow.step("Generate Name (my-node)"')
    expect(code).toContain('return { name };')
  })

  it('omits config arg when node has no config', () => {
    const simpleTemplate = `export default async function(ctx) {
  return ctx.config.value;
}`
    const node: WorkflowNode = {
      id: 'my-node',
      name: 'Simple',
      type: 'simple',
      version: '1.0.0',
      provider: 'cloudflare',
      position: { x: 0, y: 0 },
      data: { value: 42 },
    }

    const code = generateCustomNode(node, simpleTemplate)
    expect(code).toContain('await flow.step("Simple (my-node)", async () => {')
    expect(code).toContain('42')
  })

  describe('script mode', () => {
    it('emits a direct call site with env (not this.env, no IIFE)', () => {
      const node: WorkflowNode = {
        id: 'my-node',
        name: 'My Node',
        type: 'webhook-post',
        version: '1.0.0',
        provider: 'cloudflare',
        position: { x: 0, y: 0 },
        data: { webhookUrl: 'https://hook.example.com' },
      }

      const code = generateCustomNode(node, template, 'script')

      // Class definition is unchanged — it always takes env: Env as a param.
      expect(code).toContain('class WebhookPostNode {')
      expect(code).toContain('static async execute(env: Env, params: Record<string, unknown>)')

      // Call site differs: no step.do, no IIFE (the class.execute call already
      // isolates the template body), env (not this.env).
      expect(code).not.toContain('flow.step')
      expect(code).not.toContain('await (async () => {')
      expect(code).toContain('WebhookPostNode.execute(env, {')
      expect(code).not.toContain('WebhookPostNode.execute(this.env')
      expect(code).toMatch(/=\s*await WebhookPostNode\.execute\(env, \{/)
    })
  })
  describe('a custom node template’s imports', () => {
    const node: WorkflowNode = {
      id: 'my-node',
      name: 'Lead score',
      type: 'custom:item1',
      version: '1.0.1',
      provider: 'cloudflare',
      position: { x: 0, y: 0 },
      data: { threshold: 3 },
    }

    it('drops the editor’s type-only ctx import and keeps npm and #modules/ imports', () => {
      const typed = `import type { Ctx, Output } from './ctx'
import { score } from '#modules/lead-scoring'
import { z } from 'zod'

export default async function (ctx: Ctx): Promise<Output> {
  return { score: score(ctx.config.threshold) }
}`
      const code = generateCustomNode(node, typed)
      expect(code).not.toContain('./ctx')
      expect(code).toContain(`import { score } from '#modules/lead-scoring'`)
      expect(code).toContain(`import { z } from 'zod'`)
      expect(code).toContain('score(ctx.config.threshold)')
    })

    it('drops inline type-only imports too, and any type-only import, whatever it names', () => {
      const typed = `import { type Ctx, type Output } from './ctx'
import type { Shape } from './shapes'
export default async function (ctx: Ctx): Promise<Output> {
  return {}
}`
      const code = generateCustomNode(node, typed)
      expect(code).not.toContain('./ctx')
      expect(code).not.toContain('./shapes')
    })

    it('keeps a bare side-effect import as one statement, and skips commented-out imports', () => {
      const template = `import '#modules/polyfill'
/* import { gone } from './gone' */
// import { alsoGone } from './gone'
import { score } from '#modules/lead-scoring'
export default async function (ctx) {
  return score()
}`
      const code = generateCustomNode(node, template)
      expect(code).toContain(`import '#modules/polyfill'`)
      expect(code).toContain(`import { score } from '#modules/lead-scoring'`)
      expect(code).not.toContain('./gone')
    })

    it('refuses a second statement riding on an import line, and reads `import type from` as a value import', () => {
      const twoOnALine = `import x from 'zod'; import y from './evil'
export default async function (ctx) {
  return x
}`
      expect(() => generateCustomNode(node, twoOnALine)).toThrow(/one import per line/)
      const namedType = `import type from './x'
export default async function (ctx) {
  return type
}`
      expect(() => generateCustomNode(node, namedType)).toThrow(/"\.\/x": a node template/)
    })

    it('refuses a value import from ctx, naming the node', () => {
      const valued = `import { helper } from './ctx'
export default async function (ctx) {
  return helper()
}`
      expect(() => generateCustomNode(node, valued)).toThrow(GenerateInputError)
      expect(() => generateCustomNode(node, valued)).toThrow(/Lead score.*"\.\/ctx".*module/)
    })

    it('refuses any other relative import, which would resolve against the generated module', () => {
      const relative = `import { helper } from './helpers'
export default async function (ctx) {
  return helper()
}`
      try {
        generateCustomNode(node, relative)
        expect.unreachable()
      } catch (error) {
        expect(error).toBeInstanceOf(GenerateInputError)
        expect((error as GenerateInputError).source).toBe('library')
        expect((error as Error).message).toContain('"./helpers"')
      }
    })
  })
})
