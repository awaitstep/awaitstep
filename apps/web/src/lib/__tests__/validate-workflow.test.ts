import { describe, it, expect } from 'vitest'
import type { Edge } from '@xyflow/react'
import {
  BUILTIN_NODE_TYPE_LIST,
  NO_WAY_TO_START_MESSAGE,
  NodeRegistry,
  type NodeDefinition,
  type WorkflowTrigger,
  type WorkflowMetadata,
  type WorkflowNode,
} from '@awaitstep/ir'
import { validateWorkflowForPublish } from '../validate-workflow'
import { TRIGGER_NODE_ID } from '../trigger/trigger-view'
import type { FlowNode } from '../../stores/workflow-store'

function makeMetadata(overrides: Partial<WorkflowMetadata> = {}): WorkflowMetadata {
  return {
    name: 'Test Workflow',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function makeFlowNode(irNode: WorkflowNode): FlowNode {
  return {
    id: irNode.id,
    type: irNode.type,
    position: irNode.position ?? { x: 0, y: 0 },
    data: { irNode },
  }
}

function makeStepNode(
  id: string,
  overrides: Partial<{ name: string; code: string }> = {},
): FlowNode {
  return makeFlowNode({
    id,
    type: 'step',
    name: overrides.name ?? 'My Step',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code: overrides.code ?? 'return { ok: true };' },
  })
}

function makeEdge(source: string, target: string, label?: string): Edge {
  return { id: `${source}-${target}`, source, target, ...(label ? { label } : {}) }
}

describe('validateWorkflowForPublish', () => {
  // ── Workflow-level ──

  describe('workflow-level', () => {
    it('errors when workflow name is empty', () => {
      const result = validateWorkflowForPublish(
        makeMetadata({ name: '' }),
        [makeStepNode('s1')],
        [],
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          nodeId: null,
          message: 'Workflow name is empty',
        }),
      )
      expect(result.canPublish).toBe(false)
    })

    it('errors when workflow name is whitespace', () => {
      const result = validateWorkflowForPublish(
        makeMetadata({ name: '   ' }),
        [makeStepNode('s1')],
        [],
      )
      expect(result.canPublish).toBe(false)
    })

    it('errors when no nodes', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: 'The workflow is empty. Add a node to start.',
        }),
      )
      expect(result.canPublish).toBe(false)
    })

    it('errors on cycle', () => {
      const nodes = [makeStepNode('a'), makeStepNode('b')]
      const edges = [makeEdge('a', 'b'), makeEdge('b', 'a')]
      const result = validateWorkflowForPublish(makeMetadata(), nodes, edges)
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: 'The workflow loops back on itself. Remove a connection to break the loop.',
        }),
      )
    })

    it('errors on unreachable node', () => {
      const nodes = [makeStepNode('a'), makeStepNode('b'), makeStepNode('c')]
      const edges = [makeEdge('a', 'b')]
      const result = validateWorkflowForPublish(makeMetadata(), nodes, edges)
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          nodeId: 'c',
          message: 'Not connected to the rest of the workflow. Connect it or remove it.',
        }),
      )
      expect(result.canPublish).toBe(false)
    })
  })

  // ── step ──

  describe('step', () => {
    it('errors when name is empty', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [makeStepNode('s1', { name: '' })],
        [],
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Step name is empty' }),
      )
    })

    it('errors when code is empty', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [makeStepNode('s1', { code: '' })],
        [],
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Step code is empty' }),
      )
    })

    it('errors on nested step call', () => {
      const code =
        'await step.do("inner", async (ctx) => {\n  await step.do("bad", async (ctx) => { return 1; });\n});'
      const result = validateWorkflowForPublish(makeMetadata(), [makeStepNode('s1', { code })], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: expect.stringContaining('cannot be called from a step’s code'),
        }),
      )
    })

    it('passes for valid step', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [makeStepNode('s1')], [])
      expect(result.canPublish).toBe(true)
      expect(result.issues.filter((i) => i.nodeId === 's1' && i.severity === 'error')).toHaveLength(
        0,
      )
    })
  })

  // ── sleep ──

  describe('sleep', () => {
    it('errors when duration is 0', () => {
      const node = makeFlowNode({
        id: 's1',
        type: 'sleep',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { duration: 0 },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Duration is 0 or negative' }),
      )
    })

    it('errors when duration exceeds 365 days', () => {
      const node = makeFlowNode({
        id: 's1',
        type: 'sleep',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { duration: '366 days' },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Duration exceeds 365 days' }),
      )
    })

    it('passes for valid duration', () => {
      const node = makeFlowNode({
        id: 's1',
        type: 'sleep',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { duration: '10 seconds' },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues.filter((i) => i.nodeId === 's1' && i.severity === 'error')).toHaveLength(
        0,
      )
    })
  })

  // ── sleep-until ──

  describe('sleep_until', () => {
    it('errors when timestamp is empty', () => {
      const node = makeFlowNode({
        id: 's1',
        type: 'sleep_until',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { timestamp: '' },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Timestamp is empty' }),
      )
    })

    it.each([
      ['text that is no date', 'not-a-date'],
      ['an expression', '{{trigger.at}}'],
      ['loose text Date.parse reads', 'June 1, 2026'],
      ['a date with no time zone', '2026-06-01T09:30:00'],
    ])('errors when timestamp is %s', (_, timestamp) => {
      const node = makeFlowNode({
        id: 's1',
        type: 'sleep_until',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { timestamp },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message:
            'Timestamp needs a fixed date and time with a time zone, like 2026-01-01T09:00:00Z',
        }),
      )
    })

    it('passes for valid timestamp', () => {
      const node = makeFlowNode({
        id: 's1',
        type: 'sleep_until',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { timestamp: '2026-06-01T00:00:00Z' },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues.filter((i) => i.nodeId === 's1' && i.severity === 'error')).toHaveLength(
        0,
      )
    })
  })

  // ── branch ──

  describe('branch', () => {
    it('errors on an arm that leads straight into a step another path also reaches', () => {
      // A parallel's arms don't run their meeting point inside each arm.
      const branch = makeFlowNode({
        id: 'b1',
        type: 'parallel',
        name: 'Paid',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {},
      })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [branch, makeStepNode('late', { name: 'Late' }), makeStepNode('ship', { name: 'Ship' })],
        [
          { id: 'a', source: 'b1', target: 'ship' },
          { id: 'b', source: 'b1', target: 'late' },
          { id: 'c', source: 'late', target: 'ship' },
        ],
      )
      expect(result.canPublish).toBe(false)
      expect(result.issues).toContainEqual({
        severity: 'error',
        nodeId: 'b1',
        nodeName: 'Paid',
        message:
          'Paid’s arm leads straight into Ship, which another path also reaches. Add a step to that arm first.',
      })
    })

    it('accepts a branch arm leading straight into where the other arm ends', () => {
      const branch = makeFlowNode({
        id: 'b1',
        type: 'branch',
        name: 'Paid',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          branches: [
            { label: 'yes', condition: 'true' },
            { label: 'no', condition: '' },
          ],
        },
      })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [branch, makeStepNode('late', { name: 'Late' }), makeStepNode('ship', { name: 'Ship' })],
        [
          { id: 'a', source: 'b1', target: 'ship', label: 'yes' },
          { id: 'b', source: 'b1', target: 'late', label: 'no' },
          { id: 'c', source: 'late', target: 'ship' },
        ],
      )
      expect(result.issues.filter((i) => /leads straight into/.test(i.message))).toEqual([])
    })

    it('accepts a single-condition branch (if without else)', () => {
      const node = makeFlowNode({
        id: 'b1',
        type: 'branch',
        name: 'Check',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { branches: [{ label: 'yes', condition: 'true' }] },
      })
      const target = makeFlowNode({
        id: 'inside',
        type: 'step',
        name: 'Inside',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { code: 'return 1;' },
      })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node, target],
        [{ id: 'e0', source: 'b1', target: 'inside', label: 'yes' }],
      )
      expect(result.issues).not.toContainEqual(
        expect.objectContaining({ severity: 'error', message: expect.stringMatching(/branches/i) }),
      )
    })

    it('errors with zero branches', () => {
      const node = makeFlowNode({
        id: 'b1',
        type: 'branch',
        name: 'Check',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { branches: [] },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Branch has no conditions' }),
      )
    })

    it('errors on duplicate branch labels', () => {
      const node = makeFlowNode({
        id: 'b1',
        type: 'branch',
        name: 'Check',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          branches: [
            { label: 'yes', condition: 'true' },
            { label: 'yes', condition: '' },
          ],
        },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: 'Two branches are labeled "yes". Give each a unique label.',
        }),
      )
    })

    it('errors when branch with condition has no connected target', () => {
      const node = makeFlowNode({
        id: 'b1',
        type: 'branch',
        name: 'Check',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          branches: [
            { label: 'yes', condition: 'x > 0' },
            { label: 'no', condition: '' },
          ],
        },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: 'Branch "yes" has no connection. Connect it or remove the branch.',
        }),
      )
    })

    it('warns when no default/else branch', () => {
      const node = makeFlowNode({
        id: 'b1',
        type: 'branch',
        name: 'Check',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          branches: [
            { label: 'yes', condition: 'x > 0' },
            { label: 'no', condition: 'x <= 0' },
          ],
        },
      })
      const edges = [makeEdge('b1', 't1', 'yes'), makeEdge('b1', 't2', 'no')]
      const targets = [makeStepNode('t1'), makeStepNode('t2')]
      const result = validateWorkflowForPublish(makeMetadata(), [node, ...targets], edges)
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'warning',
          message: 'Add a last branch with no condition to cover every other case.',
        }),
      )
    })

    it('passes for valid branch with default', () => {
      const node = makeFlowNode({
        id: 'b1',
        type: 'branch',
        name: 'Check',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {
          branches: [
            { label: 'yes', condition: 'x > 0' },
            { label: 'else', condition: '' },
          ],
        },
      })
      const edges = [makeEdge('b1', 't1', 'yes'), makeEdge('b1', 't2', 'else')]
      const targets = [makeStepNode('t1'), makeStepNode('t2')]
      const result = validateWorkflowForPublish(makeMetadata(), [node, ...targets], edges)
      const branchErrors = result.issues.filter((i) => i.nodeId === 'b1' && i.severity === 'error')
      expect(branchErrors).toHaveLength(0)
    })
  })

  // ── parallel ──

  describe('parallel', () => {
    it('errors with 0 outgoing edges', () => {
      const node = makeFlowNode({
        id: 'p1',
        type: 'parallel',
        name: 'Fan Out',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {},
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: 'Nothing is connected to this node. Connect the nodes to run at the same time.',
        }),
      )
    })

    it('warns with only 1 outgoing edge', () => {
      const node = makeFlowNode({
        id: 'p1',
        type: 'parallel',
        name: 'Fan Out',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {},
      })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node, makeStepNode('t1')],
        [makeEdge('p1', 't1')],
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'warning',
          message: 'Only one node is connected. Connect at least two to run them at the same time.',
        }),
      )
    })

    it('passes with 2+ outgoing edges', () => {
      const node = makeFlowNode({
        id: 'p1',
        type: 'parallel',
        name: 'Fan Out',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: {},
      })
      const edges = [makeEdge('p1', 't1'), makeEdge('p1', 't2')]
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node, makeStepNode('t1'), makeStepNode('t2')],
        edges,
      )
      const parallelIssues = result.issues.filter((i) => i.nodeId === 'p1')
      expect(parallelIssues).toHaveLength(0)
    })
  })

  // ── http-request ──

  describe('http_request', () => {
    it('errors when url is empty', () => {
      const node = makeFlowNode({
        id: 'h1',
        type: 'http_request',
        name: 'Fetch',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { url: '', method: 'GET' },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'URL is empty' }),
      )
    })

    it('errors when method is missing', () => {
      const node = makeFlowNode({
        id: 'h1',
        type: 'http_request',
        name: 'Fetch',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { url: 'https://example.com', method: '' },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Method is missing' }),
      )
    })
  })

  // ── wait-for-event ──

  describe('wait_for_event', () => {
    function waitNode(data: Record<string, unknown>) {
      return makeFlowNode({
        id: 'w1',
        type: 'wait_for_event',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { eventType: 'approval', timeout: '30 seconds', ...data },
      })
    }

    function guarded(data: Record<string, unknown> = {}) {
      const wait = waitNode(data)
      const onEvent = makeStepNode('on-event', { name: 'On event' })
      const onTimeout = makeStepNode('on-timeout', { name: 'On timeout' })
      return {
        wait,
        nodes: [wait, onEvent, onTimeout],
        edges: [makeEdge('w1', 'on-event', 'onEvent'), makeEdge('w1', 'on-timeout', 'onTimeout')],
      }
    }

    it('errors when eventType is empty', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [waitNode({ eventType: '' })], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', message: 'Event type is empty' }),
      )
    })

    it('errors when eventType has invalid characters', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [waitNode({ eventType: 'my.event' })],
        [],
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: 'Event type has invalid characters',
        }),
      )
    })

    it('requires an on-event target', () => {
      const { nodes, edges } = guarded()
      const result = validateWorkflowForPublish(
        makeMetadata(),
        nodes.map((node) => (node.id === 'w1' ? waitNode({}) : node)),
        edges,
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          nodeId: 'w1',
          severity: 'error',
          message: 'Choose the node to run when the event arrives',
        }),
      )
    })

    it('requires an on-timeout target', () => {
      const { nodes, edges } = guarded()
      const result = validateWorkflowForPublish(
        makeMetadata(),
        nodes.map((node) => (node.id === 'w1' ? waitNode({ onEventNode: 'on-event' }) : node)),
        edges,
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          nodeId: 'w1',
          severity: 'error',
          message: 'Choose the node to run when the wait times out',
        }),
      )
    })

    it('errors when the two targets are the same', () => {
      const { nodes, edges } = guarded({ onEventNode: 'on-event', onTimeoutNode: 'on-event' })
      const result = validateWorkflowForPublish(makeMetadata(), nodes, edges)
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          nodeId: 'w1',
          severity: 'error',
          message: 'The on-event and on-timeout nodes must be different',
        }),
      )
    })

    it('errors when the timeout is omitted', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [waitNode({ timeout: '' })], [])
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          nodeId: 'w1',
          severity: 'error',
          message: 'Timeout is required',
        }),
      )
    })

    it('passes with a timeout and two distinct targets', () => {
      const { nodes, edges } = guarded({
        onEventNode: 'on-event',
        onTimeoutNode: 'on-timeout',
      })
      const result = validateWorkflowForPublish(makeMetadata(), nodes, edges)
      expect(result.issues.filter((i) => i.nodeId === 'w1' && i.severity === 'error')).toEqual([])
    })

    it('passes with a step after the wait', () => {
      const { nodes, edges } = guarded({ onEventNode: 'on-event', onTimeoutNode: 'on-timeout' })
      const after = makeStepNode('after', { name: 'After' })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [...nodes, after],
        [...edges, makeEdge('w1', 'after', 'then')],
      )
      expect(result.issues.filter((i) => i.nodeId === 'w1' && i.severity === 'error')).toEqual([])
    })

    it('errors on a second connection with the same label, or one with no label', () => {
      const { nodes, edges } = guarded({ onEventNode: 'on-event', onTimeoutNode: 'on-timeout' })
      const extra = makeStepNode('extra', { name: 'Extra' })
      for (const label of ['onEvent', undefined]) {
        const result = validateWorkflowForPublish(
          makeMetadata(),
          [...nodes, extra],
          [...edges, makeEdge('w1', 'extra', label)],
        )
        expect(result.issues).toContainEqual(
          expect.objectContaining({
            nodeId: 'w1',
            message:
              'Wait for Event connects to an on-event path, an on-timeout path and what runs after them',
          }),
        )
      }
    })
  })

  // ── settings validation ──

  describe('settings validation', () => {
    const validSettings = {
      workflowEnvVars: [{ name: 'API_KEY', value: 'secret' }],
    }

    it('passes with valid settings', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [makeStepNode('s1')],
        [],
        undefined,
        validSettings,
      )
      expect(result.issues.filter((i) => i.severity === 'error')).toHaveLength(0)
    })

    it('errors when env var name is empty', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [makeStepNode('s1')],
        [],
        undefined,
        { ...validSettings, workflowEnvVars: [{ name: '', value: 'x' }] },
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: 'Environment variable name is empty',
        }),
      )
    })

    it('errors on duplicate env var names', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [makeStepNode('s1')],
        [],
        undefined,
        {
          ...validSettings,
          workflowEnvVars: [
            { name: 'API_KEY', value: 'a' },
            { name: 'API_KEY', value: 'b' },
          ],
        },
      )
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          message: '"API_KEY" is used for more than one environment variable. Rename one.',
        }),
      )
    })

    it('skips settings validation when settings not provided', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [makeStepNode('s1')], [])
      expect(result.canPublish).toBe(true)
    })
  })

  // ── canPublish ──

  describe('a custom or marketplace node’s required fields', () => {
    const anthropic = {
      id: 'anthropic',
      name: 'Anthropic',
      version: '1.0.0',
      description: 'AI',
      category: 'AI',
      author: 'awaitstep',
      license: 'MIT',
      providers: ['cloudflare'],
      configSchema: {
        action: { type: 'select', label: 'Action', required: true, options: ['chat'] },
        message: { type: 'textarea', label: 'User Message', required: true },
        apiKey: { type: 'secret', label: 'API key', required: true, envVarName: 'ANTHROPIC_KEY' },
      },
      outputSchema: {},
    } as unknown as NodeDefinition
    const registry = new NodeRegistry()
    registry.register(anthropic)

    function node(data: Record<string, unknown>) {
      return makeFlowNode({
        id: 'ai',
        type: 'anthropic',
        name: 'Ask Claude',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data,
      })
    }

    it('warns for each empty one, without stopping a save', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node({ message: ' ' })],
        [],
        registry,
      )
      expect(
        result.issues.filter((i) => i.nodeId === 'ai').map((i) => [i.severity, i.message]),
      ).toEqual([
        ['warning', 'Action is required'],
        ['warning', 'User Message is required'],
      ])
      expect(result.canPublish).toBe(true)
    })

    it('says nothing once they are filled, or for a secret read from the environment', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node({ action: 'chat', message: 'hi' })],
        [],
        registry,
      )
      expect(result.issues.filter((i) => i.nodeId === 'ai')).toEqual([])
    })

    it('says nothing without the node definitions', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [node({})], [])
      expect(result.issues.filter((i) => i.nodeId === 'ai')).toEqual([])
    })
  })

  describe('canPublish', () => {
    it('is true for a clean workflow', () => {
      const nodes = [makeStepNode('a'), makeStepNode('b')]
      const edges = [makeEdge('a', 'b')]
      const result = validateWorkflowForPublish(makeMetadata(), nodes, edges)
      expect(result.canPublish).toBe(true)
      expect(result.issues).toHaveLength(0)
    })

    it('is true with only warnings', () => {
      // Parallel with 1 edge produces a warning
      const nodes = [
        makeFlowNode({
          id: 'p',
          type: 'parallel',
          name: 'Fan',
          position: { x: 0, y: 0 },
          version: '1.0.0',
          provider: 'cloudflare',
          data: {},
        }),
        makeStepNode('a'),
      ]
      const edges = [makeEdge('p', 'a')]
      const result = validateWorkflowForPublish(makeMetadata(), nodes, edges)
      expect(result.canPublish).toBe(true)
      expect(result.issues.length).toBeGreaterThan(0)
      expect(result.issues.every((i) => i.severity === 'warning')).toBe(true)
    })

    it('is false with any error', () => {
      const result = validateWorkflowForPublish(
        makeMetadata({ name: '' }),
        [makeStepNode('s1')],
        [],
      )
      expect(result.canPublish).toBe(false)
    })
  })

  // ── script kind ──

  describe('script kind', () => {
    it('rejects sleep nodes in scripts', () => {
      const node = makeFlowNode({
        id: 'z1',
        type: 'sleep',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { duration: '10 seconds' },
      })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node],
        [],
        undefined,
        undefined,
        'script',
      )
      expect(result.canPublish).toBe(false)
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'error',
          nodeId: 'z1',
          message: expect.stringContaining('needs a durable runtime'),
        }),
      )
    })

    it('rejects sleep_until nodes in scripts', () => {
      const node = makeFlowNode({
        id: 'z2',
        type: 'sleep_until',
        name: 'Until',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { timestamp: '2030-01-01T00:00:00Z' },
      })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node],
        [],
        undefined,
        undefined,
        'script',
      )
      expect(result.canPublish).toBe(false)
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', nodeId: 'z2' }),
      )
    })

    it('rejects wait_for_event nodes in scripts', () => {
      const node = makeFlowNode({
        id: 'z3',
        type: 'wait_for_event',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { eventType: 'order_paid' },
      })
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [node],
        [],
        undefined,
        undefined,
        'script',
      )
      expect(result.canPublish).toBe(false)
      expect(result.issues).toContainEqual(
        expect.objectContaining({ severity: 'error', nodeId: 'z3' }),
      )
    })

    it('allows sleep nodes when kind is workflow (default)', () => {
      const node = makeFlowNode({
        id: 'z4',
        type: 'sleep',
        name: 'Wait',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { duration: '10 seconds' },
      })
      const result = validateWorkflowForPublish(makeMetadata(), [node], [])
      expect(result.issues.filter((i) => i.message.includes('durable runtime'))).toHaveLength(0)
    })

    it('passes for a stateless step in a script', () => {
      const result = validateWorkflowForPublish(
        makeMetadata(),
        [makeStepNode('s1')],
        [],
        undefined,
        undefined,
        'script',
      )
      expect(result.canPublish).toBe(true)
    })
  })

  describe('sub_script nodes', () => {
    const callNode = (workerName: string) =>
      makeFlowNode({
        id: 'call',
        type: 'sub_script',
        name: 'Call',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { workerName, method: 'POST', url: 'https://invoke/' },
      })

    it('warns about an unselected worker without blocking the save', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [callNode('')], [])
      const issue = result.issues.find((i) => i.nodeId === 'call')
      expect(issue).toMatchObject({ severity: 'warning' })
      expect(issue!.message).toContain('Select a script to deploy')
      // Saving an unfinished node has to keep working; deploy is what refuses.
      expect(result.canPublish).toBe(true)
    })

    it('is satisfied once a worker is chosen', () => {
      const result = validateWorkflowForPublish(makeMetadata(), [callNode('awaitstep-4fgh')], [])
      expect(result.issues.filter((i) => i.nodeId === 'call')).toEqual([])
    })
  })
})

describe('expression references by node name', () => {
  function graph(value: string) {
    const step = makeStepNode('0of2ji3lqt72', {
      name: 'sample step',
      code: 'export default async function sample_step() { return { result: "ok" } }',
    })
    const hello = makeFlowNode({
      id: 'h',
      type: 'custom:abc',
      name: 'say hello',
      position: { x: 0, y: 100 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { name: value },
    })
    return validateWorkflowForPublish(
      makeMetadata(),
      [step, hello],
      [makeEdge('0of2ji3lqt72', 'h')],
    )
  }

  const expressionErrors = (value: string) =>
    graph(value).issues.filter((i) =>
      /in this workflow|runs after this node|this node itself|isn’t a valid expression|never closed/.test(
        i.message,
      ),
    )

  it('accepts the name a step’s code reads, as well as the node id', () => {
    expect(expressionErrors('{{sample_step.result}}')).toEqual([])
    expect(expressionErrors('{{0of2ji3lqt72.result}}')).toEqual([])
  })

  it('still refuses a name no node has', () => {
    expect(expressionErrors('{{nope.result}}')[0]?.message).toBe(
      'There’s no step called “nope” in this workflow.',
    )
  })

  it('reads a built-in node’s code fields as code even without the registry (canvas Save)', () => {
    const request = makeFlowNode({
      id: 'req',
      type: 'http_request',
      name: 'Send',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: {
        method: 'POST',
        url: 'https://example.com',
        body: 'JSON.stringify({ html: "<p>Hi {{name}}</p>".replace("{{", "") })',
      },
    })
    const result = validateWorkflowForPublish(makeMetadata(), [request], [], undefined)
    expect(result.issues.filter((i) => /valid expression|never closed/.test(i.message))).toEqual([])
  })

  it('refuses an empty or unclosed expression', () => {
    expect(expressionErrors('{{}}')[0]?.message).toBe(
      '“{{}}” isn’t a valid expression. Use {{step.field}}, {{event.payload.field}} or {{env.NAME}}.',
    )
    expect(expressionErrors('Hi {{sample_step.result')[0]?.message).toBe(
      '“{{sample_step.result” is never closed with }}.',
    )
  })

  describe('names the generated code also binds', () => {
    function loop(itemVar: string): FlowNode {
      return makeFlowNode({
        id: 'each',
        type: 'loop',
        name: 'each',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { loopType: 'forEach', collection: '[1]', itemVar },
      })
    }

    it('errors on the loop when its item is named like a step inside it, until one is renamed', () => {
      const body = makeStepNode('w', { name: 'work' })
      const issues = (itemVar: string) =>
        validateWorkflowForPublish(
          makeMetadata(),
          [loop(itemVar), body],
          [makeEdge('each', 'w', 'body')],
        ).issues
      expect(issues('work')).toContainEqual({
        severity: 'error',
        nodeId: 'each',
        nodeName: 'each',
        message: 'Loop "each" item name `work` is also step "work" inside this loop. Rename one.',
      })
      expect(issues('job').filter((i) => i.nodeId === 'each')).toEqual([])
    })

    it('errors on an inline step that declares a generated name', () => {
      const inline = makeStepNode('s1', { name: 'Prepare', code: 'const step = 1' })
      inline.data.irNode.data.inline = true
      expect(validateWorkflowForPublish(makeMetadata(), [inline], []).issues).toContainEqual({
        severity: 'error',
        nodeId: 's1',
        nodeName: 'Prepare',
        message: 'Inline step "Prepare" declares `step`, which generated code uses. Rename it.',
      })
    })
  })
})

describe('the Trigger node', () => {
  const nodes = [makeStepNode('a')]

  it.each<[string, WorkflowTrigger | null | undefined, boolean]>([
    ['HTTP off and no schedules', { inputs: [] }, false],
    ['HTTP on', { inputs: [], http: { method: 'POST' } }, true],
    ['a schedule only', { inputs: [], schedules: ['0 9 * * *'] }, true],
    ['no Trigger node', null, true],
  ])('with %s, save is refused only when nothing starts a run', (_name, trigger, saves) => {
    const result = validateWorkflowForPublish(
      makeMetadata(),
      nodes,
      [],
      undefined,
      undefined,
      'workflow',
      trigger,
    )
    expect(result.canPublish).toBe(saves)
    if (!saves) {
      expect(result.issues).toContainEqual({
        severity: 'error',
        nodeId: TRIGGER_NODE_ID,
        nodeName: 'Trigger',
        message: NO_WAY_TO_START_MESSAGE,
      })
    }
  })
})

describe('a node type that isn’t installed', () => {
  const NOT_INSTALLED = /isn’t installed/
  const node = (type: string) =>
    makeFlowNode({
      id: 'n1',
      type,
      name: 'Node',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      // What a sleep's own check reads; the other kinds ignore it.
      data: { duration: '10 seconds' },
    })
  const notInstalled = (type: string) =>
    validateWorkflowForPublish(makeMetadata(), [node(type)], [], new NodeRegistry()).issues.filter(
      (issue) => NOT_INSTALLED.test(issue.message),
    )

  // Every builtin, from the canonical list: a builtin is never "not installed",
  // whatever the registry at hand holds.
  it.each(BUILTIN_NODE_TYPE_LIST)('is never said of the builtin %s', (type) => {
    expect(notInstalled(type)).toEqual([])
  })

  it('is said of a marketplace node the registry lacks', () => {
    expect(notInstalled('slack')).toHaveLength(1)
  })
})
