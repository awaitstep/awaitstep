import { describe, expect, it, vi } from 'vitest'
import type { ScriptIR, WorkflowIR } from '@awaitstep/ir'
import {
  generateUniversalFunctionBundle,
  generateUniversalWorkflowBundle,
  type GeneratedBundle,
} from '@awaitstep/codegen'
import { generateScriptBundle } from '../../codegen/generate-script.js'
import { generateWorkflowBundle } from '../../codegen/generate-workflow.js'
import { bundleTypeErrors } from './fixtures/type-check-bundle.js'

// Each test compiles a bundle with the TypeScript compiler: past vitest's 5s default on a busy runner.
vi.setConfig({ testTimeout: 30_000 })

const WORKFLOW = 'awaitstep/workflow.ts'
const FUNCTION = 'awaitstep/function.ts'

const asScript = (ir: WorkflowIR): ScriptIR => ({ ...ir, kind: 'script' })

// The portable modules the editor shows, and the Cloudflare ones that deploy.
const EMITTERS: [string, (ir: WorkflowIR) => GeneratedBundle, string][] = [
  ['a portable workflow', (ir) => generateUniversalWorkflowBundle(ir), WORKFLOW],
  ['a portable function', (ir) => generateUniversalFunctionBundle(asScript(ir)), FUNCTION],
  ['a Cloudflare workflow', (ir) => generateWorkflowBundle(ir), WORKFLOW],
  ['a Cloudflare function', (ir) => generateScriptBundle(asScript(ir)), FUNCTION],
]
const WORKFLOWS = EMITTERS.filter(([, , path]) => path === WORKFLOW)

const sourceOf = (bundle: GeneratedBundle, path: string): string =>
  bundle.files.find((file) => file.path === path)?.source ?? ''

function node(
  id: string,
  type: string,
  name: string,
  data: Record<string, unknown>,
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

/**
 * What a function may hold too: `cart` is an HTTP reply and `rates` a called
 * function's answer, both of a shape AwaitStep cannot know, like the payload.
 */
const lookups: WorkflowIR = {
  metadata: { name: 'lookups', version: 1, createdAt: '', updatedAt: '' },
  nodes: [
    node('cart', 'http_request', 'cart', {
      method: 'GET',
      url: 'https://example.com/carts/{{event.payload.orderId}}',
    }),
    node('rates', 'sub_script', 'rates', { scriptName: 'rates-worker', url: '/', method: 'GET' }),
    node('big', 'branch', 'big', {
      branches: [
        { label: 'big', condition: 'cart && cart.total > 500 && rates.eur > 0' },
        { label: 'small', condition: '' },
      ],
    }),
    node('noted', 'step', 'noted', {
      inline: true,
      code: 'const order = event.payload.orderId',
    }),
  ],
  edges: [
    { id: 'e1', source: 'cart', target: 'rates' },
    { id: 'e2', source: 'rates', target: 'big' },
    { id: 'e3', source: 'big', target: 'noted', label: 'big' },
  ],
  entryNodeId: 'cart',
}

/**
 * A refund approval, with what only a workflow holds: `approval` is a waited
 * event and `child` a called workflow's answer.
 */
function refund(lastCondition: string): WorkflowIR {
  return {
    metadata: { name: 'refund approval', version: 1, createdAt: '', updatedAt: '' },
    nodes: [
      node('cart', 'http_request', 'cart', {
        method: 'GET',
        url: 'https://example.com/carts/{{event.payload.orderId}}',
      }),
      node('child', 'sub_workflow', 'child', {
        workflowName: 'ChildFlow',
        input: '{ total: cart.total }',
        waitForCompletion: true,
      }),
      node('rates', 'sub_script', 'rates', { scriptName: 'rates-worker', url: '/', method: 'GET' }),
      node('big', 'branch', 'big', {
        branches: [
          { label: 'needs approval', condition: 'cart && cart.total > 500 && rates.eur > 0' },
          { label: 'small', condition: '' },
        ],
      }),
      node('approval', 'wait_for_event', 'approval', {
        eventType: 'cart-approved',
        timeout: '3 days',
      }),
      node('timed-out', 'step', 'timed out', {
        inline: true,
        code: 'return { amount: cart.total, order: event.payload.orderId }',
      }),
      node('decided', 'branch', 'decided', {
        branches: [
          { label: 'approved', condition: lastCondition },
          { label: 'rejected', condition: '' },
        ],
      }),
      node('refunded', 'step', 'refunded', {
        inline: true,
        code: 'return { amount: cart.total, by: approval.payload.authorized_by, child: child.output.id }',
      }),
      node('small-refund', 'step', 'small refund', {
        inline: true,
        code: 'return { amount: cart.total }',
      }),
    ],
    edges: [
      { id: 'e1', source: 'cart', target: 'child' },
      { id: 'e2', source: 'child', target: 'rates' },
      { id: 'e3', source: 'rates', target: 'big' },
      { id: 'e4', source: 'big', target: 'approval', label: 'needs approval' },
      { id: 'e5', source: 'big', target: 'small-refund', label: 'small' },
      { id: 'e6', source: 'approval', target: 'timed-out', label: 'onTimeout' },
      { id: 'e7', source: 'approval', target: 'decided', label: 'onEvent' },
      { id: 'e8', source: 'decided', target: 'refunded', label: 'approved' },
    ],
    entryNodeId: 'cart',
  }
}

describe('generated code that reads a value of unknown shape', () => {
  // The node editors type these values `any`; a generated module is checked against the runtime's
  // own types, and is read-only: an error here is one nobody can fix.
  it.each(EMITTERS)(
    'in %s, reads fields of the payload, an HTTP reply and a called function’s answer without a type error',
    (_kind, generate, path) => {
      const bundle = generate(lookups)
      const source = sourceOf(bundle, path)
      // The reads are in the module as written: the check below is about them.
      expect(source).toContain('event.payload.orderId')
      expect(source).toContain('cart.total > 500 && rates.eur > 0')
      expect(bundleTypeErrors(bundle, path)).toEqual([])
    },
  )

  it.each(WORKFLOWS)(
    'in %s, reads fields of a waited event and a called workflow’s answer without a type error',
    (_kind, generate, path) => {
      const bundle = generate(refund('approval.payload.approved === true'))
      const source = sourceOf(bundle, path)
      expect(source).toContain('approval.payload.approved === true')
      expect(source).toContain('child.output.id')
      expect(bundleTypeErrors(bundle, path)).toEqual([])
    },
  )

  it.each(WORKFLOWS)('in %s, still reports a name that does not exist', (_kind, generate, path) => {
    const bundle = generate(refund('aproval.payload.approved === true'))
    expect(bundleTypeErrors(bundle, path)).toEqual([expect.stringContaining("'aproval'")])
  })
})
