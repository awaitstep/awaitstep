import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ItemCallInputs, ItemCallOption, WorkflowIR } from '@awaitstep/ir'
import { generateUniversalWorkflow } from '@awaitstep/codegen'
import { installFakeApi } from '../../../__tests__/fake-api/fake-api'
import { renderWithDashboardApi } from '../../../__tests__/fake-api/render-with-dashboard-api'
import { ApiClientProvider } from '../../../contexts/api-client-context'
import { buildIRFromState } from '../../../lib/build-ir'
import { useCanvasLayoutStore } from '../../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { NodeConfigPanel } from '../node-config-panel'

// A Call Workflow whose target declares inputs is set one value per input:
// what is typed is the node's saved data, and the generated call sends it.

const SCORE_LEAD: ItemCallOption = {
  id: 'wf-score',
  name: 'Score lead',
  sharedFrom: null,
  workspaceSlug: 'sales',
  liveOn: [],
}

const TAKES: ItemCallInputs = {
  inputs: [
    { name: 'email', type: 'string', format: 'email' },
    { name: 'seats', type: 'integer', required: false, default: 1 },
  ],
}

const callNode = {
  id: 'call_1',
  type: 'sub_workflow',
  name: 'Score it',
  position: { x: 0, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data: { target: 'awaitstep', workflowId: 'wf-score', waitForCompletion: false, params: {} },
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
  api.on('GET /workflows/:id/page/call-picked', () => SCORE_LEAD)
  api.on('GET /workflows/:id/page/call-inputs', () => TAKES)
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

function generated(): string {
  const { metadata, workflowEnvVars, runtimeResources, runtimeProvider, nodes, edges, nameStyle } =
    useWorkflowStore.getState()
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
  return generateUniversalWorkflow(ir as WorkflowIR)
}

describe('Call Workflow: its target’s inputs as a form', () => {
  it('flags what is missing or wrong, and filling the form changes the generated call', async () => {
    renderPanel()
    await userEvent.click(screen.getByRole('tab', { name: /^Input/ }))

    const email = await screen.findByRole('textbox', { name: /email/ })
    // Nothing sent yet: the required input is flagged, the one with a default is not.
    expect(screen.getByText('Required')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /seats/ })).toHaveAttribute('placeholder', '1')

    await userEvent.type(email, 'nope')
    await waitFor(() => expect(screen.getByText(/Invalid email/i)).toBeInTheDocument())

    await userEvent.clear(email)
    await userEvent.type(email, '{{{{trigger.email}}')
    await userEvent.type(screen.getByRole('textbox', { name: /seats/ }), '3')
    await waitFor(() =>
      expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.inputs).toEqual({
        email: '{{trigger.email}}',
        seats: 3,
      }),
    )
    expect(screen.queryByText('Required')).not.toBeInTheDocument()
    expect(generated()).toContain('input: { email: trigger.email, seats: 3 }')
  })

  it('keeps the one code box for a call written as code, until switched to the form', async () => {
    useWorkflowStore.setState((state) => ({
      nodes: state.nodes.map((node) => ({
        ...node,
        data: { irNode: { ...callNode, data: { ...callNode.data, input: '{ email: "a@b.co" }' } } },
      })),
    }))
    renderPanel()
    await userEvent.click(screen.getByRole('tab', { name: /^Input/ }))

    await screen.findByRole('radio', { name: 'Code' })
    expect(screen.getByRole('radio', { name: 'Code' })).toBeChecked()
    expect(screen.queryByRole('textbox', { name: /email/ })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'One per input' }))
    expect(await screen.findByRole('textbox', { name: /email/ })).toBeInTheDocument()
    expect(generated()).toContain('input: {}')
  })
})
