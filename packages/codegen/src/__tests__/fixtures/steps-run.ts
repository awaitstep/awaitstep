import { transpileToJS } from '../../transpile.js'

/**
 * Runs a generated workflow with every step module stubbed, and returns the
 * ids of the steps that ran, in order. Each stub returns `values`, so a
 * condition such as `Fetch.paid` reads `values.paid`; the steps in `throwing`
 * throw once they have run.
 */
export async function stepsRun(
  code: string,
  values: Record<string, unknown>,
  throwing: readonly string[] = [],
): Promise<string[]> {
  const ran: string[] = []
  const body = (await transpileToJS(code))
    .replace(
      /^import (\$\w+) from "#app\/steps\/(\w+?)(?:-[0-9a-f]{6})?\.js";$/gm,
      (_, binding: string, id: string) =>
        `const ${binding} = () => { ran.push(${JSON.stringify(id)}); if (throwing.includes(${JSON.stringify(id)})) throw new Error(${JSON.stringify(id)}); return values; };`,
    )
    .replace(/^import .*$/gm, '')
    .replace('export default', 'return')
  const workflow = new Function('ran', 'values', 'throwing', 'defineWorkflow', 'stepArgs', body)(
    ran,
    values,
    throwing,
    (definition: unknown) => definition,
    () => ({}),
  ) as { run(flow: unknown): Promise<unknown> }
  const call = (_name: string, configOrFn: unknown, fn?: unknown) =>
    (typeof fn === 'function' ? fn : (configOrFn as (ctx: object) => unknown))({})
  await workflow.run({ env: {}, event: {}, step: call, block: call })
  return ran
}
