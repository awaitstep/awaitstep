import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ItemCallOption, WorkflowIR } from '@awaitstep/ir'
import { generateUniversalWorkflow } from '@awaitstep/codegen'
import { installFakeApi } from '../../../__tests__/fake-api/fake-api'
import { renderWithDashboardApi } from '../../../__tests__/fake-api/render-with-dashboard-api'
import { ApiClientProvider } from '../../../contexts/api-client-context'
import { buildIRFromState } from '../../../lib/build-ir'
import { useCanvasLayoutStore } from '../../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { NodeConfigPanel } from '../node-config-panel'

// Picking what a Call Workflow node calls is what its deploy binds: the pick
// is the node's saved data, and the generated code starts that workflow.

const SCORE_LEAD: ItemCallOption = {
  id: 'wf-score',
  name: 'Score lead',
  sharedFrom: 'Ops',
  workspaceSlug: 'ops',
  liveOn: [{ account: 'Acme production', version: 4 }],
}

const callNode = {
  id: 'call_1',
  type: 'sub_workflow',
  name: 'Score it',
  position: { x: 0, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data: {
    target: 'awaitstep',
    workflowId: '',
    input: '',
    waitForCompletion: true,
    timeout: '5 minutes',
    params: {},
  },
}

beforeEach(() => {
  useWorkflowStore.getState().reset()
  useCanvasLayoutStore.getState().setInspectorOpen(true)
  useWorkflowStore.setState({
    workflowId: 'wf-1',
    kind: 'workflow',
    selectedNodeId: callNode.id,
    nodes: [
      {
        id: callNode.id,
        type: callNode.type,
        position: callNode.position,
        data: { irNode: callNode },
      },
    ],
    edges: [],
  } as never)
})

function renderPanel() {
  const api = installFakeApi()
  api.on('GET /workflows/:id/page/call-options', () => [SCORE_LEAD])
  api.on('GET /workflows/:id/page/call-picked', () => SCORE_LEAD)
  renderWithDashboardApi(
    <ApiClientProvider
      scope={{ organizationId: 'org-acme', projectId: 'p-101', workspaceId: 'ws-sales' }}
    >
      <NodeConfigPanel />
    </ApiClientProvider>,
    { api },
  )
  return api
}

describe('Call Workflow: picking what it calls', () => {
  it('writes the picked id, opens the other tabs, and the generated code starts that workflow', async () => {
    const api = renderPanel()
    // Nothing is picked: the other tabs wait, and nothing has been read yet.
    expect(screen.getByRole('tab', { name: /^Input/ })).toBeDisabled()
    expect(api.requestsTo('GET /workflows/:id/page/call-options')).toHaveLength(0)

    await userEvent.click(screen.getByRole('button', { name: 'Workflow: Pick a workflow' }))
    await userEvent.click(await screen.findByRole('option', { name: /Score lead/ }))

    const saved = useWorkflowStore.getState().nodes[0]!.data.irNode
    expect(saved.data.workflowId).toBe('wf-score')
    expect(screen.getByRole('tab', { name: /^Input/ })).toBeEnabled()
    await waitFor(() => expect(screen.getByText('v4 live on Acme production')).toBeInTheDocument())

    const {
      metadata,
      workflowEnvVars,
      runtimeResources,
      runtimeProvider,
      nodes,
      edges,
      nameStyle,
    } = useWorkflowStore.getState()
    const ir = buildIRFromState({
      metadata,
      nameStyle,
      workflowEnvVars,
      runtimeResources,
      runtimeProvider,
      trigger: null,
      nodes,
      edges,
      kind: 'workflow',
    })
    expect(generateUniversalWorkflow(ir as WorkflowIR)).toContain(
      'flow.startWorkflow({ workflow: "wf-score", waitForCompletion: true',
    )
  })
})
