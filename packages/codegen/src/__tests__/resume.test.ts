import { describe, expect, it } from 'vitest'
import { validateIR, type WorkflowIR } from '@awaitstep/ir'
import { generatedCodeProblems } from '../generated-code-problems.js'
import { generateUniversalWorkflow } from '../graph/universal.js'
import { transpileToJS } from '../transpile.js'
import digest from './fixtures/inline-loop-total.json' with { type: 'json' }

type Records = Map<string, unknown>

/**
 * Runs a generated workflow as Cloudflare does: a step answers from `records`
 * when it has one, without running its code, and records what it returns when
 * it runs. Each step module returns what it was handed, so what a step was
 * given shows in the record. Returns what every step ran with, this time.
 */
async function runOnce(code: string, payload: unknown, records: Records) {
  const body = (await transpileToJS(code))
    .replace(
      /^import (\$\w+) from "#app\/steps\/(\w+?)(?:-[0-9a-f]{6})?\.js";$/gm,
      (_, binding: string) => `const ${binding} = (args) => args.inputs;`,
    )
    .replace(/^import .*$/gm, '')
    .replace('export default', 'return')
  const workflow = new Function('defineWorkflow', 'stepArgs', body)(
    (definition: unknown) => definition,
    (args: unknown) => args,
  ) as { run(flow: unknown): Promise<unknown> }
  const ran = new Map<string, unknown>()
  const plain = async (_name: string, fn: () => unknown) => fn()
  await workflow.run({
    env: {},
    event: { payload },
    async step(name: string, configOrFn: unknown, fn?: unknown) {
      if (records.has(name)) return records.get(name)
      const out = await (typeof fn === 'function' ? fn : (configOrFn as (ctx: object) => unknown))(
        {},
      )
      records.set(name, out)
      ran.set(name, out)
      return out
    },
    block: plain,
    inline: plain,
    mark() {},
    async sleep() {},
  })
  return ran
}

// After a sleep or wait Cloudflare may hibernate a run and start `run()` again
// from the top: finished steps answer from their records and are not run.
describe('a run resumed after a sleep', () => {
  it('gives a loop of inline code the same total as the first time', async () => {
    const ir = digest as unknown as WorkflowIR
    expect(validateIR(ir).ok).toBe(true)
    expect(generatedCodeProblems(ir)).toEqual([])
    const code = generateUniversalWorkflow(ir)
    const payload = { invoices: [{ amount: 10 }, { amount: 20 }, { amount: 30 }, { amount: 40 }] }

    // The first time: everything runs up to the sleep, which ends this lifetime.
    const records: Records = new Map()
    await runOnce(code, payload, records)
    const send = [...records.keys()].find((name) => name.startsWith('send_digest'))!
    expect(records.get(send)).toEqual({ total: 100 })
    records.delete(send)

    // The resume: the loop runs again, as inline code anywhere does.
    const resumed = await runOnce(code, payload, records)
    expect(resumed.get(send)).toEqual({ total: 100 })
  })

  it('gives a parallel of inline code the same list as the first time', async () => {
    const node = (id: string, type: string, data: Record<string, unknown>) =>
      ({ id, type, name: id, version: '1.0.0', provider: 'cloudflare', position: { x: 0, y: 0 }, data }) // prettier-ignore
    const ir = {
      kind: 'workflow',
      irVersion: 4,
      metadata: { name: 'Checks', version: 1, createdAt: 't', updatedAt: 't' },
      entryNodeId: 'start',
      nodes: [
        node('start', 'step', { inline: true, code: 'const passed: string[] = []' }),
        node('checks', 'parallel', {}),
        node('check_a', 'step', { inline: true, code: 'passed.push("a")' }),
        node('check_b', 'step', { inline: true, code: 'passed.push("b")' }),
        node('pause', 'sleep', { duration: '10 minutes' }),
        node('report', 'step', { code: 'export default async function report({ inputs }) {\n  return { passed: inputs.passed }\n}\n' }), // prettier-ignore
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'checks' },
        { id: 'e2', source: 'checks', target: 'check_a' },
        { id: 'e3', source: 'checks', target: 'check_b' },
        { id: 'e4', source: 'checks', target: 'pause', label: 'then' },
        { id: 'e5', source: 'pause', target: 'report' },
      ],
    } as unknown as WorkflowIR
    expect(validateIR(ir).ok).toBe(true)
    expect(generatedCodeProblems(ir)).toEqual([])
    const code = generateUniversalWorkflow(ir)

    const records: Records = new Map()
    await runOnce(code, {}, records)
    const report = [...records.keys()].find((name) => name.startsWith('report'))!
    expect(records.get(report)).toEqual({ passed: ['a', 'b'] })
    records.delete(report)

    const resumed = await runOnce(code, {}, records)
    expect(resumed.get(report)).toEqual({ passed: ['a', 'b'] })
  })
})
