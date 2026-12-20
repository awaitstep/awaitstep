import { describe, it, expect } from 'vitest'
import type { WorkflowIR } from '@awaitstep/ir'
import {
  generateUniversalFunctionBundle,
  generateUniversalWorkflow,
  generateUniversalWorkflowBundle,
  UNIVERSAL_ENV_PATH,
  UNIVERSAL_FUNCTION_PATH,
  UNIVERSAL_WORKFLOW_PATH,
} from '../graph/universal.js'

function ir(nodes: WorkflowIR['nodes'], extra: Partial<WorkflowIR> = {}): WorkflowIR {
  return {
    metadata: { name: 'sample workflow', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges: [],
    entryNodeId: nodes[0]?.id,
    ...extra,
  }
}

function node(
  id: string,
  type: string,
  name: string,
  data: Record<string, unknown> = {},
): WorkflowIR['nodes'][number] {
  return {
    id,
    type,
    name,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }
}

describe('generateUniversalWorkflowBundle', () => {
  it('emits a portable workflow module with no provider bootstrap', () => {
    const bundle = generateUniversalWorkflowBundle(
      ir([node('s1', 'step', 'Fetch data', { code: 'return fetch("https://example.com")' })]),
    )

    expect(bundle.entry).toBe(UNIVERSAL_WORKFLOW_PATH)
    expect(bundle.primary).toBe(UNIVERSAL_WORKFLOW_PATH)
    expect(bundle.files.map((file) => file.path)).toEqual(
      expect.arrayContaining([UNIVERSAL_WORKFLOW_PATH, UNIVERSAL_ENV_PATH, 'steps/s1.ts']),
    )
    expect(bundle.files.some((file) => file.path === 'worker.ts')).toBe(false)

    const source = bundle.files.find((file) => file.path === UNIVERSAL_WORKFLOW_PATH)!.source
    expect(source).toContain('defineWorkflow<Env>')
    expect(source).toContain('#awaitstep/runtime')
    expect(source).not.toMatch(/cloudflare/i)
    expect(source).not.toContain('WorkflowEntrypoint')
    expect(source).not.toContain('env.WORKFLOW')
  })

  it('imports the timeout helper only when the graph has a wait', () => {
    const withWait = generateUniversalWorkflow(
      ir([node('w1', 'wait_for_event', 'Wait for approval', { eventType: 'approval' })]),
    )
    expect(withWait).toContain('waitForEventOrTimeout')
    expect(withWait).toContain('waitForEventOrTimeout(flow, "Wait for approval (w1)", {')
    expect(withWait).not.toContain('.catch(')
    expect(withWait).not.toContain('_timedOut')
    expect(withWait).not.toMatch(/^\s*let /m)

    const withoutWait = generateUniversalWorkflow(
      ir([node('s1', 'step', 'Fetch data', { code: 'return 1' })]),
    )
    expect(withoutWait).not.toContain('waitForEventOrTimeout')
  })

  it('keeps the project’s own handler file in a portable bundle', () => {
    const bundle = generateUniversalWorkflowBundle(
      ir([node('s1', 'step', 'Fetch data', { code: 'return 1' })], {
        runtime: {
          files: [
            { path: 'handlers.ts', source: '@fetch function handler() {}' },
            { path: 'lib/format.ts', source: 'export const x = 1' },
          ],
        },
      }),
    )
    expect(bundle.files.map((file) => file.path)).toContain('lib/format.ts')
    expect(bundle.files.map((file) => file.path)).toContain('handlers.ts')
  })

  it('writes env names into a plain string Env interface', () => {
    const bundle = generateUniversalWorkflowBundle(
      ir([node('s1', 'step', 'Call API', { code: 'return fetch(env.API_URL)' })]),
      { envVarNames: ['API_KEY'] },
    )

    const env = bundle.files.find((file) => file.path === UNIVERSAL_ENV_PATH)!.source
    expect(env).toContain('API_KEY: string;')
    expect(env).toContain('API_URL: string;')
    expect(env).not.toMatch(/KVNamespace|D1Database|R2Bucket|Fetcher|Workflow/)
  })

  it('types the bindings the provider passes, a binding winning over an env name it shares', () => {
    const bundle = generateUniversalWorkflowBundle(
      ir([node('s1', 'step', 'Load', { code: 'return env.DB' })]),
      {
        envVarNames: ['API_KEY'],
        envBindings: [
          { name: 'DB', type: 'D1Database' },
          { name: 'CACHE', type: 'KVNamespace' },
        ],
      },
    )

    const env = bundle.files.find((file) => file.path === UNIVERSAL_ENV_PATH)!.source
    expect(env).toContain('DB: D1Database;')
    expect(env).toContain('CACHE: KVNamespace;')
    expect(env).toContain('API_KEY: string;')
    expect(env).not.toContain('DB: string;')
  })

  it('declares runtime.env names even when no node reads them', () => {
    const bundle = generateUniversalWorkflowBundle(
      ir([node('s1', 'step', 'Call API', { code: 'return 1' })], {
        runtime: { env: [{ name: 'HANDLER_TOKEN', secret: true }] },
      }),
    )

    const env = bundle.files.find((file) => file.path === UNIVERSAL_ENV_PATH)!.source
    expect(env).toContain('HANDLER_TOKEN: string;')
  })

  it('keeps the portable step syntax for branches and parallel paths', () => {
    const code = generateUniversalWorkflow(
      ir(
        [
          node('br', 'branch', 'Check', { branches: [{ label: 'yes', condition: 'true' }] }),
          node('p', 'parallel', 'Fan out'),
          node('s1', 'step', 'Work', { code: 'return 1' }),
        ],
        {
          edges: [
            { id: 'e1', source: 'br', target: 'p', label: 'yes' },
            { id: 'e2', source: 'p', target: 's1', label: 'one' },
          ],
        },
      ),
    )

    expect(code).toContain('if (true)')
    expect(code).toContain('Promise.allSettled')
    expect(code).toContain('flow.step(')
  })

  it.each([
    [
      'the picked id, leaving out names kept from the Cloudflare side',
      {
        target: 'awaitstep',
        workflowId: 'wf_1',
        params: { cf: { scriptName: 'old', workflowName: 'old', className: 'Old', binding: 'X' } },
      },
      'flow.startWorkflow({ workflow: "wf_1", waitForCompletion: false, params: {"cf":{"binding":"X"}} })',
    ],
    [
      'the typed workflow name, with its Worker and class',
      {
        target: 'cloudflare',
        workflowId: 'wf_1',
        params: { cf: { scriptName: 'billing', workflowName: 'charge', className: 'Charge' } },
      },
      'flow.startWorkflow({ workflow: "charge", waitForCompletion: false, params: {"cf":{"scriptName":"billing","workflowName":"charge","className":"Charge"}} })',
    ],
    [
      'the typed names trimmed, as the deploy binds them',
      {
        target: 'cloudflare',
        params: {
          cf: { scriptName: ' billing ', workflowName: 'charge ', className: ' Charge', note: 1 },
        },
      },
      'flow.startWorkflow({ workflow: "charge", waitForCompletion: false, params: {"cf":{"note":1,"scriptName":"billing","workflowName":"charge","className":"Charge"}} })',
    ],
  ])('emits a provider-neutral call naming %s', (_, data, call) => {
    const code = generateUniversalWorkflow(
      ir([node('sub', 'sub_workflow', 'Onboard', { ...data, waitForCompletion: false })]),
    )
    expect(code).toContain(call)
  })

  it('waits for the child by reading its status until it ends or the time set has passed', () => {
    const code = generateUniversalWorkflow(
      ir([
        node('sub', 'sub_workflow', 'Onboard', {
          target: 'awaitstep',
          workflowId: 'onboarding',
          timeout: '2 hours',
        }),
      ]),
    )
    expect(code).toContain(
      'const Onboard = await flow.awaitWorkflow("Onboard (sub)--await", Onboard__instance.instanceId, { workflow: "onboarding", waitForCompletion: true, timeout: "2 hours" });',
    )
    expect(code).not.toContain('Still running')
  })

  it('only starts the child in a function, whatever its saved wait settings say', () => {
    const script = {
      ...ir([
        node('sub', 'sub_workflow', 'Onboard', {
          target: 'awaitstep',
          workflowId: 'onboarding',
          waitForCompletion: true,
          timeout: '2 hours',
        }),
      ]),
      kind: 'script' as const,
    }
    const source = generateUniversalFunctionBundle(script).files.find(
      (file) => file.path === UNIVERSAL_FUNCTION_PATH,
    )!.source
    expect(source).toContain('flow.startWorkflow({ workflow: "onboarding" })')
    expect(source).not.toMatch(/awaitWorkflow|waitForCompletion|2 hours/)
  })

  it('keeps a sub-workflow’s instance apart from a step named like it', () => {
    const code = generateUniversalWorkflow(
      ir(
        [
          node('sub', 'sub_workflow', 'Onboard', { target: 'awaitstep', workflowId: 'onboarding' }),
          node('next', 'step', 'Onboard instance', { code: 'return 1' }),
          node('use', 'step', 'Use', { code: 'const seen = Onboard_instance;', inline: true }),
        ],
        {
          edges: [
            { id: 'e1', source: 'sub', target: 'next' },
            { id: 'e2', source: 'next', target: 'use' },
          ],
        },
      ),
    )
    // One declaration each: the step's value and the started instance.
    expect(code.match(/const Onboard_instance = /g)).toHaveLength(1)
    expect(code.match(/const Onboard__instance = /g)).toHaveLength(1)
  })

  it('emits a provider-neutral call for a sub-script', () => {
    const code = generateUniversalWorkflow(
      ir([
        node('call', 'sub_script', 'Pricing', {
          scriptId: 'pricing-svc',
          method: 'GET',
          url: 'https://pricing/quote',
          params: { cf: { binding: 'PRICING' } },
        }),
      ]),
    )
    expect(code).toContain(
      'flow.callScript({ script: "pricing-svc", method: "GET", url: "https://pricing/quote", params: {"cf":{"binding":"PRICING"}} })',
    )
    expect(code).not.toMatch(/cloudflare/i)
  })

  it('gives a portable function with a sub call an optional platform parameter', () => {
    const script = {
      ...ir([
        node('call', 'sub_script', 'Pricing', {
          scriptId: 'pricing-svc',
          method: 'GET',
          url: 'https://pricing/quote',
        }),
      ]),
      kind: 'script' as const,
    }
    const bundle = generateUniversalFunctionBundle(script)
    expect(bundle.files.map((file) => file.path)).not.toContain('awaitstep/platform.ts')
    const source = bundle.files.find((file) => file.path === UNIVERSAL_FUNCTION_PATH)!.source
    expect(source).toContain('platform?: PlatformHost')
    expect(source).toContain('flow.callScript(')
    expect(source).not.toMatch(/cloudflare/i)
  })

  it('carries the step manifest so a runner can map labels back to nodes', () => {
    const bundle = generateUniversalWorkflowBundle(
      ir([node('s1', 'step', 'Fetch data', { code: 'return 1' })]),
    )
    expect(bundle.manifest?.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 's1',
          filePath: 'steps/s1.ts',
          stepName: 'Fetch data (s1)',
        }),
      ]),
    )
  })
})

describe('generateUniversalFunctionBundle', () => {
  it('drops an unread binding even when the node’s name is its variable name', () => {
    // The label `transform (transform)` carries the name twice (SDK ids are often
    // the name); neither is a read of `transform`.
    const script = {
      ...ir(
        [
          node('transform', 'step', 'transform', { code: 'return 1' }),
          node('s2', 'step', 'Result', { code: 'return 2', export: true }),
        ],
        { edges: [{ id: 'e1', source: 'transform', target: 's2' }], entryNodeId: 'transform' },
      ),
      kind: 'script' as const,
    }
    const source = generateUniversalFunctionBundle(script).files.find(
      (file) => file.path === UNIVERSAL_FUNCTION_PATH,
    )!.source
    expect(source).toContain('flow.step("transform (transform)"')
    expect(source).not.toContain('const transform =')
  })

  it('emits a portable runGraph with no provider bootstrap', () => {
    const script = {
      ...ir([node('s1', 'step', 'Fetch data', { code: 'return 42', export: true })]),
      kind: 'script' as const,
    }
    const bundle = generateUniversalFunctionBundle(script)

    expect(bundle.entry).toBe(UNIVERSAL_FUNCTION_PATH)
    expect(bundle.files.some((file) => file.path === 'worker.ts')).toBe(false)
    const source = bundle.files.find((file) => file.path === UNIVERSAL_FUNCTION_PATH)!.source
    expect(source).toContain('export async function runGraph(env: Env')
    expect(source).not.toMatch(/cloudflare/i)
    expect(source).not.toContain('export default {')
    expect(source).toContain('return { Fetch_data }')
  })
})
