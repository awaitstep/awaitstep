import { TRIGGER_NODE_ID } from '../trigger/trigger-view'
import { describe, it, expect } from 'vitest'
import {
  buildWorkflowStoreState,
  nodeParamApplied,
  nodeToSelectOnce,
  deriveReadOnlyState,
  deriveDeploymentState,
} from '../hydrate-workflow'
import { buildIRFromState } from '../build-ir'
import type { WorkflowSummary, WorkflowVersion, WorkflowFull, VersionSummary } from '../api-client'

const baseWorkflow: WorkflowSummary = {
  id: 'wf1',
  name: 'Test Workflow',
  description: 'A test',
  envVars: null,
  triggerCode: null,
  dependencies: null,
  currentVersionId: 'v1',
  createdAt: '2025-01-01',
  updatedAt: '2025-01-02',
}

const baseVersion: WorkflowVersion = {
  id: 'v1',
  workflowId: 'wf1',
  version: 1,
  ir: JSON.stringify({
    metadata: { name: 'WF', version: 1, createdAt: '2025-01-01', updatedAt: '2025-01-01' },
    entryNodeId: 'n1',
    nodes: [
      {
        id: 'n1',
        type: 'step',
        name: 'Step 1',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { code: 'return 1;' },
      },
      {
        id: 'n2',
        type: 'step',
        name: 'Step 2',
        version: '1.0.0',
        provider: 'cloudflare',
        data: { code: 'return 2;' },
      },
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
  }),
  locked: 0,
  createdAt: '2025-01-01',
}

describe('nodeToSelectOnce', () => {
  it('selects the URL’s node the first time', () => {
    expect(nodeToSelectOnce('n1', undefined)).toBe('n1')
  })

  it('does not select it again after a refetch re-hydrates the graph', () => {
    expect(nodeToSelectOnce('n1', 'n1')).toBeUndefined()
  })
})

describe('buildWorkflowStoreState', () => {
  it('opens a version saved with step bodies as step modules, reading earlier steps from inputs', () => {
    const version: WorkflowVersion = {
      ...baseVersion,
      ir: JSON.stringify({
        ...(JSON.parse(baseVersion.ir) as object),
        nodes: [
          ...(JSON.parse(baseVersion.ir) as { nodes: unknown[] }).nodes.slice(0, 1),
          {
            id: 'n2',
            type: 'step',
            name: 'Step 2',
            version: '1.0.0',
            provider: 'cloudflare',
            data: { code: 'return Step_1 + 1;' },
          },
        ],
      }),
    }
    const state = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    const nodes = state.nodes as { data: { irNode: { data: { code: string } } } }[]
    const codes = nodes.map((n) => n.data.irNode.data.code)
    expect(codes[0]).toBe(
      'export default async function Step_1({ env, event, inputs, ctx }) {\n  return 1;\n}\n',
    )
    expect(codes[1]).toBe(
      'export default async function Step_2({ env, event, inputs, ctx }) {\n  const { Step_1 } = inputs;\n  return Step_1 + 1;\n}\n',
    )
  })

  it.each([
    [
      'a workflow with no version starts with the default Trigger node',
      null,
      { inputs: [], http: { method: 'POST' } },
    ],
    ['a version without a trigger opens without one', baseVersion, null],
    [
      'a version with a trigger opens with it',
      {
        ...baseVersion,
        ir: JSON.stringify({
          ...JSON.parse(baseVersion.ir),
          trigger: { inputs: [{ name: 'email', type: 'string' }], schedules: ['0 9 * * *'] },
        }),
      },
      { inputs: [{ name: 'email', type: 'string' }], schedules: ['0 9 * * *'] },
    ],
  ])('%s, and saves it back as it is', (_name, version, trigger) => {
    const state = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    expect(state.trigger).toEqual(trigger)
    const ir = buildIRFromState({
      ...(state as Parameters<typeof buildIRFromState>[0]),
      nodes: [],
      edges: [],
    })
    if (trigger) expect(ir.trigger).toEqual(trigger)
    else expect(ir).not.toHaveProperty('trigger')
  })

  it('maps server workflow fields to metadata', () => {
    const result = buildWorkflowStoreState(baseWorkflow, null, 3, false)
    expect(result.metadata).toEqual({
      name: 'Test Workflow',
      description: 'A test',
      version: 3,
      createdAt: '2025-01-01',
      updatedAt: '2025-01-02',
    })
  })

  it('reads a workflow with no description (null from the API) as none, so a save can send it back', () => {
    const state = buildWorkflowStoreState({ ...baseWorkflow, description: null }, null, 0, false)
    const metadata = state.metadata as { description?: string | null }
    expect(metadata.description).toBeUndefined()
    // JSON drops undefined: the save's PATCH leaves the description alone instead of sending null.
    expect(JSON.stringify({ description: metadata.description })).toBe('{}')
  })

  it('starts the IR at version 1 when nothing is saved yet, as the API requires on the first save', () => {
    const state = buildWorkflowStoreState(baseWorkflow, null, 0, false)
    expect((state.metadata as { version: number }).version).toBe(1)
  })

  it('empties the canvas when its only version was undone, and keeps what was never saved', () => {
    const undone = buildWorkflowStoreState(baseWorkflow, null, 0, false, { heldGraphHash: 'h1' })
    expect(undone).toMatchObject({ nodes: [], edges: [], graphHash: null })
    const unsaved = buildWorkflowStoreState(baseWorkflow, null, 0, false, { heldGraphHash: null })
    expect(unsaved).not.toHaveProperty('nodes')
  })

  it('opens clean, with readOnly taken from the parameter', () => {
    expect(buildWorkflowStoreState(baseWorkflow, null, 1, true)).toMatchObject({
      isDirty: false,
      readOnly: true,
    })
    expect(buildWorkflowStoreState(baseWorkflow, null, 1, false).readOnly).toBe(false)
  })

  it.each([
    [
      'valid JSON',
      JSON.stringify([{ name: 'KEY', value: 'val' }]),
      [{ name: 'KEY', value: 'val' }],
    ],
    ['broken JSON', '{broken', []],
    ['JSON that is not a list', JSON.stringify({ not: 'array' }), []],
  ])('reads envVars from %s', (_name, envVars, expected) => {
    const result = buildWorkflowStoreState({ ...baseWorkflow, envVars }, null, 1, false)
    expect(result.workflowEnvVars).toEqual(expected)
  })

  it.each([
    ['takes the column’s triggerCode', 'return { params }', 'return { params }'],
    ['defaults to an empty string', null, ''],
  ])('%s', (_name, triggerCode, expected) => {
    const result = buildWorkflowStoreState({ ...baseWorkflow, triggerCode }, null, 1, false)
    expect(result.triggerCode).toBe(expected)
  })

  it('ignores trigger code an older IR still carries once the project is on handler modules', () => {
    const version = {
      id: 'v1',
      workflowId: 'wf1',
      version: 1,
      ir: JSON.stringify({
        nodes: [],
        edges: [],
        runtime: { triggerCode: '@fetch function old() {}' },
      }),
      locked: 0,
      createdAt: '',
    }
    expect(
      buildWorkflowStoreState({ ...baseWorkflow, triggerCode: null }, version, 1, false)
        .triggerCode,
    ).toBe('@fetch function old() {}')
    expect(
      buildWorkflowStoreState({ ...baseWorkflow, triggerCode: null }, version, 1, false, {
        handlerModules: true,
      }).triggerCode,
    ).toBe('')
  })

  it.each([
    ['an object', JSON.stringify({ lodash: '4.0.0' }), { lodash: '4.0.0' }],
    ['broken JSON', 'not json', {}],
    ['an array', JSON.stringify(['not', 'object']), {}],
  ])('reads dependencies from %s', (_name, dependencies, expected) => {
    const result = buildWorkflowStoreState({ ...baseWorkflow, dependencies }, null, 1, false)
    expect(result.dependencies).toEqual(expected)
  })

  it('keeps the Trigger node selected across a refetch, and drops it once the node is gone', () => {
    const trigger = { inputs: [], http: { method: 'POST' as const } }
    const withTrigger = {
      ...baseVersion,
      ir: JSON.stringify({ ...JSON.parse(baseVersion.ir), trigger }),
    }
    const kept = buildWorkflowStoreState(baseWorkflow, withTrigger, 1, false, {
      keepSelectedNodeId: TRIGGER_NODE_ID,
    })
    expect(kept.selectedNodeId).toBe(TRIGGER_NODE_ID)
    // The saved trigger is what the banner and Save compare against.
    expect(kept.savedTrigger).toEqual(trigger)
    expect(
      buildWorkflowStoreState(baseWorkflow, baseVersion, 1, false, {
        keepSelectedNodeId: TRIGGER_NODE_ID,
      }).selectedNodeId,
    ).toBeNull()
  })

  it('puts the ring back on the selected node when the graph is rebuilt, e.g. after a save', () => {
    const result = buildWorkflowStoreState(baseWorkflow, baseVersion, 1, false, {
      keepSelectedNodeId: 'n2',
    })
    expect(result.selectedNodeId).toBe('n2')
    const nodes = result.nodes as { id: string; selected?: boolean }[]
    expect(nodes.find((n) => n.id === 'n2')?.selected).toBe(true)
    expect(nodes.find((n) => n.id === 'n1')?.selected).toBeUndefined()
  })

  it('prefers the URL’s node, and keeps the selection when that node is missing', () => {
    expect(
      buildWorkflowStoreState(baseWorkflow, baseVersion, 1, false, {
        selectNodeId: 'n1',
        keepSelectedNodeId: 'n2',
      }).selectedNodeId,
    ).toBe('n1')
    expect(
      buildWorkflowStoreState(baseWorkflow, baseVersion, 1, false, {
        selectNodeId: 'deleted',
        keepSelectedNodeId: 'n2',
      }).selectedNodeId,
    ).toBe('n2')
  })

  it('parses IR nodes and edges from version data', () => {
    const result = buildWorkflowStoreState(baseWorkflow, baseVersion, 1, false)
    const nodes = result.nodes as {
      id: string
      type: string
      position: { x: number; y: number }
      data: { irNode: { id: string } }
    }[]
    expect(nodes).toHaveLength(2)
    expect(nodes[0].id).toBe('n1')
    expect(nodes[0].type).toBe('step')
    expect(nodes[0].data.irNode.id).toBe('n1')

    const edges = result.edges as { id: string; source: string; target: string }[]
    expect(edges).toHaveLength(1)
    expect(edges[0]).toEqual({ id: 'e1', source: 'n1', target: 'n2' })
  })

  it('opens an edge’s saved sides as its handles', () => {
    const ir = JSON.parse(baseVersion.ir)
    ir.edges = [{ id: 'e1', source: 'n1', target: 'n2', sourceSide: 'right', targetSide: 'top' }]
    const result = buildWorkflowStoreState(
      baseWorkflow,
      { ...baseVersion, ir: JSON.stringify(ir) },
      1,
      false,
    )
    expect(result.edges).toEqual([
      { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out-right', targetHandle: 'in-top' },
    ])
  })

  it('maps custom node types to "custom" flow type', () => {
    const version = {
      ...baseVersion,
      ir: JSON.stringify({
        metadata: { name: 'WF', version: 1, createdAt: '2025-01-01', updatedAt: '2025-01-01' },
        entryNodeId: 'n1',
        nodes: [
          {
            id: 'n1',
            type: 'resend_send_email',
            name: 'Send Email',
            position: { x: 0, y: 0 },
            version: '1.0.0',
            provider: 'cloudflare',
            data: {},
          },
        ],
        edges: [],
      }),
    }
    const result = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    const nodes = result.nodes as { type: string }[]
    expect(nodes[0].type).toBe('custom')
  })

  it('hydrates schema-invalid legacy rows through the lenient fallback', () => {
    // Rows saved before the versions route validated IR can miss required
    // fields (here: metadata/entryNodeId, node name) yet must still load.
    const version = {
      ...baseVersion,
      ir: JSON.stringify({
        nodes: [{ id: 'n1', type: 'step', position: { x: 0, y: 0 }, data: {} }],
        edges: [],
      }),
    }
    const result = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    const nodes = result.nodes as { id: string }[]
    expect(nodes).toHaveLength(1)
    expect(nodes[0].id).toBe('n1')
  })

  it.each([
    ['a readable', { version: '1.0.0', provider: 'cloudflare', position: { x: 0, y: 0 } }],
    ['a schema-invalid', {}],
  ])('opens %s older row with its typed ${…} converted, as the next save stores it', (_n, rest) => {
    const node = { id: 'a', type: 'http_request', name: 'A', ...rest }
    const ir = {
      metadata: { name: 'W', version: 1, createdAt: '', updatedAt: '' },
      entryNodeId: 'a',
      nodes: [{ ...node, data: { method: 'GET', url: 'https://x/${env.HOST}' } }],
      edges: [],
    }
    const state = buildWorkflowStoreState(
      baseWorkflow,
      { ...baseVersion, ir: JSON.stringify(ir) },
      1,
      false,
    )
    const [opened] = state.nodes as { data: { irNode: { data: { url: string } } } }[]
    expect(opened!.data.irNode.data.url).toBe('https://x/{{env.HOST}}')
  })

  it('keeps only an edge’s own fields from a legacy row', () => {
    const version = {
      ...baseVersion,
      ir: JSON.stringify({
        nodes: [{ id: 'n1', type: 'step', position: { x: 0, y: 0 }, data: {} }],
        edges: [
          null,
          { id: 'bad', source: 1, target: 'n1' },
          {
            id: 'e1',
            source: 'n1',
            target: 'n2',
            label: 'then',
            sourceSide: 'right',
            targetSide: 'constructor',
            sourceHandle: 'constructor',
            className: 'x',
          },
        ],
      }),
    }
    const result = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    expect(result.edges).toEqual([
      { id: 'e1', source: 'n1', target: 'n2', label: 'then', sourceHandle: 'out-right' },
    ])
  })

  it('fills triggerCode and dependencies from ir.runtime when columns are empty', () => {
    const ir = JSON.parse(baseVersion.ir)
    ir.runtime = { triggerCode: 'from-runtime', dependencies: { zod: '^4.0.0' } }
    const version = { ...baseVersion, ir: JSON.stringify(ir) }
    const result = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    expect(result.triggerCode).toBe('from-runtime')
    expect(result.dependencies).toEqual({ zod: '^4.0.0' })
  })

  it('columns win over runtime while dual-write is active', () => {
    const ir = JSON.parse(baseVersion.ir)
    ir.runtime = { triggerCode: 'stale-runtime' }
    const version = { ...baseVersion, ir: JSON.stringify(ir) }
    const wf = { ...baseWorkflow, triggerCode: 'fresh-column' }
    const result = buildWorkflowStoreState(wf, version, 1, false)
    expect(result.triggerCode).toBe('fresh-column')
  })

  it('surfaces runtime.env declarations as blank-valued env vars (import round-trip)', () => {
    const ir = JSON.parse(baseVersion.ir)
    ir.runtime = { env: [{ name: 'API_KEY', secret: true }, { name: 'REGION' }] }
    const version = { ...baseVersion, ir: JSON.stringify(ir) }
    const result = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    expect(result.workflowEnvVars).toEqual([
      { name: 'SECRET_API_KEY', value: '' },
      { name: 'REGION', value: '' },
    ])
  })

  it('column env vars win over runtime declarations', () => {
    const ir = JSON.parse(baseVersion.ir)
    ir.runtime = { env: [{ name: 'FROM_RUNTIME' }] }
    const version = { ...baseVersion, ir: JSON.stringify(ir) }
    const wf = { ...baseWorkflow, envVars: JSON.stringify([{ name: 'FROM_COLUMN', value: 'x' }]) }
    const result = buildWorkflowStoreState(wf, version, 1, false)
    expect(result.workflowEnvVars).toEqual([{ name: 'FROM_COLUMN', value: 'x' }])
  })

  it('resets runtimeResources on every hydrate — no leak across workflows', () => {
    const result = buildWorkflowStoreState(baseWorkflow, baseVersion, 1, false)
    expect(result.runtimeResources).toEqual([])
    expect(result.runtimeProvider).toBeNull()
  })

  it('migrates v2 runtime.bindings into runtimeResources before the next save', () => {
    const ir = JSON.parse(baseVersion.ir)
    ir.runtime = { bindings: [{ name: 'KV_CACHE', type: 'kv', resourceId: 'abc' }] }
    const version = { ...baseVersion, ir: JSON.stringify(ir) }
    const result = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    expect(result.runtimeResources).toEqual([{ name: 'KV_CACHE', kind: 'kv', resourceId: 'abc' }])
    const saved = buildIRFromState(result as never) as {
      runtime?: { resources?: unknown }
    }
    expect(saved.runtime?.resources).toEqual([{ name: 'KV_CACHE', kind: 'kv', resourceId: 'abc' }])
  })

  it('loads binding declarations and their provider', () => {
    const ir = JSON.parse(baseVersion.ir)
    ir.runtime = {
      provider: 'cloudflare',
      resources: [{ name: 'KV_CACHE', kind: 'kv', resourceId: 'abc', provider: 'cloudflare' }],
    }
    const version = { ...baseVersion, ir: JSON.stringify(ir) }
    const result = buildWorkflowStoreState(baseWorkflow, version, 1, false)
    expect(result.runtimeResources).toEqual([
      { name: 'KV_CACHE', kind: 'kv', resourceId: 'abc', provider: 'cloudflare' },
    ])
    expect(result.runtimeProvider).toBe('cloudflare')
  })

  it.each([
    ['IR that is not array-shaped', JSON.stringify({ nodes: 'nope' })],
    ['IR that is not JSON', 'not json'],
  ])('opens no graph from %s', (_name, ir) => {
    const result = buildWorkflowStoreState(baseWorkflow, { ...baseVersion, ir }, 1, false)
    expect(result.nodes).toBeUndefined()
    expect(result.edges).toBeUndefined()
  })

  it('opens no graph without a version', () => {
    expect(buildWorkflowStoreState(baseWorkflow, null, 1, false).nodes).toBeUndefined()
  })
})

describe('deriveReadOnlyState', () => {
  const versions = [
    { id: 'v2', version: 2, locked: 0, createdAt: '' },
    { id: 'v1', version: 1, locked: 0, createdAt: '' },
  ]

  it.each([
    ['an older version', 'v1', 'v2', versions, { isReadOnly: true, readOnlyVersion: 1 }],
    ['no version in the URL', undefined, 'v2', versions, { isReadOnly: false }],
    ['the current version in the URL', 'v2', 'v2', versions, { isReadOnly: false }],
    ['no current version yet', 'v1', null, versions, { isReadOnly: false }],
    [
      'a version beyond the newest 100 the list holds, with no number to show',
      'v5',
      'v105',
      [{ id: 'v105', version: 105 }] as unknown as VersionSummary[],
      { isReadOnly: true, readOnlyVersion: undefined },
    ],
  ])('is read-only state for %s', (_name, param, current, loaded, expected) => {
    expect(deriveReadOnlyState(param, current, loaded)).toMatchObject(expected)
  })
})

describe('deriveDeploymentState', () => {
  const live = (account: string, versionId: string, version: number) => ({
    id: account,
    name: account,
    deploymentId: `d-${account}`,
    callable: false,
    versionId,
    version,
    versionLocked: false,
    deployedAt: '',
    deployedByName: null,
  })
  const full = (
    currentVersionId: string,
    liveDeployments: ReturnType<typeof live>[],
  ): WorkflowFull => ({
    workflow: { ...baseWorkflow, currentVersionId },
    version: null,
    graphHash: null,
    versions: [{ id: 'v2', version: 2, locked: 0, createdAt: '' }],
    handlers: { modules: false, consumedQueues: [] },
    liveDeployments,
  })

  it('is deployed while live on any account, naming the newest live version', () => {
    const result = deriveDeploymentState(full('v2', [live('c-b', 'v1', 1), live('c-a', 'v2', 2)]))
    expect(result.hasActiveDeployment).toBe(true)
    expect(result.deployedVersion).toEqual({ id: 'v1', version: 1 })
  })

  it('returns hasActiveDeployment false when no deployment', () => {
    const result = deriveDeploymentState(full('v2', []))
    expect(result.hasActiveDeployment).toBe(false)
    expect(result.hasUndeployedChanges).toBe(false)
  })

  it('has undeployed changes only while the latest version is live on no account', () => {
    // Another account's newer deploy of older work doesn't hide that v2 is live on c-a.
    expect(
      deriveDeploymentState(full('v2', [live('c-b', 'v1', 1), live('c-a', 'v2', 2)]))
        .hasUndeployedChanges,
    ).toBe(false)
    expect(deriveDeploymentState(full('v2', [live('c-b', 'v1', 1)])).hasUndeployedChanges).toBe(
      true,
    )
  })

  it('handles undefined fullData', () => {
    const result = deriveDeploymentState(undefined)
    expect(result.hasActiveDeployment).toBe(false)
    expect(result.currentVersion).toBe(0)
  })
})

describe('buildWorkflowStoreState graphHash', () => {
  it('carries the loaded version’s graph hash into the store, as the next save’s base', () => {
    const state = buildWorkflowStoreState(baseWorkflow, baseVersion, 1, false, { graphHash: 'g1' })
    expect(state.graphHash).toBe('g1')
  })

  it('names only a graph the canvas actually shows: an unreadable IR leaves it null', () => {
    const unreadable = { ...baseVersion, ir: '{not json' }
    expect(
      buildWorkflowStoreState(baseWorkflow, unreadable, 1, false, { graphHash: 'g1' }).graphHash,
    ).toBeNull()
    const noGraph = { ...baseVersion, ir: JSON.stringify({ metadata: {} }) }
    expect(
      buildWorkflowStoreState(baseWorkflow, noGraph, 1, false, { graphHash: 'g1' }).graphHash,
    ).toBeNull()
  })

  it('is null when nothing says otherwise (no version to compare with)', () => {
    expect(buildWorkflowStoreState(baseWorkflow, null, 0, false).graphHash).toBeNull()
    expect(
      buildWorkflowStoreState(baseWorkflow, null, 0, false, { graphHash: null }).graphHash,
    ).toBeNull()
  })
})

describe('nodeParamApplied', () => {
  it.each([
    [
      'selected on this hydration',
      { wanted: '__trigger__', selected: '__trigger__' },
      '__trigger__',
    ],
    ['nothing asked of this hydration', { wanted: undefined, selected: null }, '__trigger__'],
    // Arriving from Code: the cached read predates the node, the fresh one has it.
    ['not there yet in a stale read', { wanted: '__trigger__', selected: null }, undefined],
  ])('%s', (_name, input, expected) => {
    expect(nodeParamApplied({ param: '__trigger__', applied: undefined, ...input })).toBe(expected)
  })
})
