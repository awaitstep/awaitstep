import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { NodeConfigPanel } from '../node-config-panel'
import { StepFields } from '../step-fields'

// Monaco has no place in jsdom; the editor is a textarea here.
vi.mock('../../ui/code-editor', () => ({
  CodeEditor: ({
    value,
    onChange,
    height,
    readOnly,
  }: {
    value: string
    onChange: (v: string) => void
    height?: string
    readOnly?: boolean
  }) => (
    <textarea
      aria-label="code"
      data-height={height}
      data-readonly={String(readOnly ?? false)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}))

const CHARGE_MODULE =
  'export default async function Charge_card({ env, event, inputs, ctx }) {\n  return { result: "ok" };\n}\n'

function step(data: Record<string, unknown> = {}) {
  return {
    id: 'k3j9x_a1b2c3',
    type: 'step',
    name: 'Charge card',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code: CHARGE_MODULE, ...data } as Record<string, unknown>,
  }
}

function select(irNode: ReturnType<typeof step>, kind: 'workflow' | 'script' = 'workflow') {
  useWorkflowStore.setState({
    kind,
    selectedNodeId: irNode.id,
    nodes: [{ id: irNode.id, type: irNode.type, position: irNode.position, data: { irNode } }],
    edges: [],
  } as never)
}

beforeEach(() => {
  useWorkflowStore.getState().reset()
})

describe('NodeConfigPanel for a step', () => {
  it('hides retries and timeout once the step is inline, and brings them back when inline is off', async () => {
    select(step())
    render(<NodeConfigPanel />)
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.inline).toBe(true)
    expect(screen.queryByText('Retry Limit')).toBeNull()
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    expect(screen.getByLabelText('Retry Limit')).toBeInTheDocument()
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.inline).toBe(false)
  })

  it('leaving an empty Retry delay sets nothing on the step', () => {
    select(step(), 'script')
    render(<NodeConfigPanel />)
    const delay = screen.getByLabelText('Retry Delay')
    fireEvent.focus(delay)
    fireEvent.blur(delay)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data).toEqual({ code: CHARGE_MODULE })
    expect(screen.getByRole('button', { name: /Execution/ })).toHaveTextContent(/retries 2$/)
  })

  it('keeps the node selected when Close is pressed in the enlarged editor on empty code', async () => {
    select(step({ code: '' }))
    render(<NodeConfigPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'Enlarge editor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Close panel' }))
    expect(useWorkflowStore.getState().selectedNodeId).toBe('k3j9x_a1b2c3')
  })

  it('writes a name typed just before another node is picked into the first node, not the second', async () => {
    const first = step()
    const second = { ...step(), id: 'second', name: 'Second' }
    useWorkflowStore.setState({
      kind: 'workflow',
      selectedNodeId: first.id,
      nodes: [first, second].map((n) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        data: { irNode: n },
      })),
      edges: [],
    } as never)
    render(<NodeConfigPanel />)
    const name = screen.getByLabelText('Name')
    fireEvent.change(name, { target: { value: 'Charge card now' } })
    act(() => useWorkflowStore.getState().selectNode('second'))
    const nodes = useWorkflowStore.getState().nodes
    expect(nodes.find((n) => n.id === first.id)!.data.irNode.name).toBe('Charge card now')
    expect(nodes.find((n) => n.id === 'second')!.data.irNode.name).toBe('Second')
  })

  it('is read-only for a read-only version: no control takes input and nothing is written', async () => {
    select(step({ retryLimit: 3 }))
    useWorkflowStore.setState({ readOnly: true })
    render(<NodeConfigPanel />)
    expect(screen.getByLabelText('Name')).toBeDisabled()
    expect(screen.getByLabelText('Retry Limit')).toBeDisabled()
    expect(screen.getByRole('switch', { name: 'Inline, no step' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete node' })).toBeDisabled()
    expect(screen.getByLabelText('code')).toHaveAttribute('data-readonly', 'true')
    fireEvent.change(screen.getByLabelText('code'), { target: { value: 'return 2;' } })
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.code).toBe(CHARGE_MODULE)
    expect(useWorkflowStore.getState().isDirty).toBe(false)
  })

  it('writes an edit to the step code into the node', async () => {
    select(step())
    render(<NodeConfigPanel />)
    await userEvent.clear(screen.getByLabelText('code'))
    await userEvent.type(screen.getByLabelText('code'), 'return 1;')
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.code).toBe('return 1;')
  })
})

describe('NodeConfigPanel: returning a value from a function', () => {
  function selectTwo(kind: 'workflow' | 'script', secondData: Record<string, unknown> = {}) {
    const first = {
      ...step({ code: 'export default async function fetch_user({ env }) {\n  return 1;\n}\n' }),
      id: 'first',
      name: 'fetch user',
    }
    const second = {
      ...step({
        code: 'export default async function Second({ env }) {\n  return 2;\n}\n',
        ...secondData,
      }),
      id: 'second',
      name: 'Second',
    }
    useWorkflowStore.setState({
      kind,
      selectedNodeId: 'second',
      nodes: [first, second].map((n) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        data: { irNode: n },
      })),
      edges: [{ id: 'e1', source: 'first', target: 'second' }],
    } as never)
  }

  it('offers the switch in a function only, with the key the value would come back under', async () => {
    selectTwo('workflow')
    const { unmount } = render(<NodeConfigPanel />)
    expect(screen.queryByRole('switch', { name: 'Return this value' })).toBeNull()
    unmount()
    selectTwo('script')
    render(<NodeConfigPanel />)
    const toggle = screen.getByRole('switch', { name: 'Return this value' })
    expect(screen.getByText('Would be in the response as')).toBeInTheDocument()
    expect(screen.getByText('Second')).toBeInTheDocument()
    await userEvent.click(toggle)
    expect(useWorkflowStore.getState().nodes[1]!.data.irNode.data.export).toBe(true)
    expect(screen.getByText('In the response as')).toBeInTheDocument()
    expect(screen.getByLabelText('Response key')).toHaveAttribute('placeholder', 'Second')
  })

  it('writes the response key, and says when it is not an identifier', () => {
    selectTwo('script', { export: true })
    render(<NodeConfigPanel />)
    const key = screen.getByLabelText('Response key')
    fireEvent.change(key, { target: { value: 'User' } })
    fireEvent.blur(key)
    expect(useWorkflowStore.getState().nodes[1]!.data.irNode.data.exportAs).toBe('User')
    expect(screen.getByText('User')).toBeInTheDocument()
    fireEvent.change(key, { target: { value: '2bad' } })
    fireEvent.blur(key)
    expect(screen.getByText(/cannot start with a digit/)).toBeInTheDocument()
    fireEvent.change(key, { target: { value: '' } })
    fireEvent.blur(key)
    expect(useWorkflowStore.getState().nodes[1]!.data.irNode.data).not.toHaveProperty('exportAs')
  })

  it('shows a legacy EXPORT_ name as returned, locked, with why', () => {
    selectTwo('script')
    useWorkflowStore.setState((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === 'second'
          ? { ...n, data: { irNode: { ...n.data.irNode, name: 'EXPORT_Result' } } }
          : n,
      ),
    }))
    render(<NodeConfigPanel />)
    const toggle = screen.getByRole('switch', { name: 'Return this value' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('Result')).toBeInTheDocument()
    expect(screen.queryByLabelText('Response key')).toBeNull()
  })

  it('hides the row for an inline step', () => {
    selectTwo('script', { inline: true })
    render(<NodeConfigPanel />)
    expect(screen.queryByRole('switch', { name: 'Return this value' })).toBeNull()
  })

  it('offers no response row on a kind without a value, like a sleep', () => {
    select(
      {
        ...step(),
        id: 'nap',
        type: 'sleep',
        name: 'Nap',
        data: { duration: '10 seconds' },
      } as never,
      'script',
    )
    render(<NodeConfigPanel />)
    expect(screen.queryByRole('switch', { name: 'Return this value' })).toBeNull()
  })

  it('offers an http request the switch, off by default, and writes it on', async () => {
    select(
      {
        ...step(),
        id: 'req',
        type: 'http_request',
        name: 'Ping',
        data: { url: 'https://example.com', method: 'GET' },
      },
      'script',
    )
    render(<NodeConfigPanel />)
    const toggle = screen.getByRole('switch', { name: 'Return this value' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('Would be in the response as')).toBeInTheDocument()
    expect(screen.getByText('Ping')).toBeInTheDocument()
    expect(screen.queryByLabelText('Response key')).toBeNull()
    await userEvent.click(toggle)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.export).toBe(true)
    expect(screen.getByText('In the response as')).toBeInTheDocument()
    expect(screen.getByLabelText('Response key')).toHaveAttribute('placeholder', 'Ping')
  })

  it('offers the durable switch on an http request in both kinds, off by default', async () => {
    select(
      {
        ...step(),
        id: 'req',
        type: 'http_request',
        name: 'Ping',
        data: { url: 'https://example.com', method: 'GET' },
      },
      'workflow',
    )
    render(<NodeConfigPanel />)
    expect(screen.queryByRole('switch', { name: 'Return this value' })).toBeNull()
    const durable = screen.getByRole('switch', { name: 'Durable' })
    expect(durable).toHaveAttribute('aria-checked', 'false')
    // The retry policy only applies inside a step, so it is not offered yet.
    expect(screen.queryByText('Retry Limit')).toBeNull()
    await userEvent.click(durable)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.durable).toBe(true)
    expect(screen.getByText('Retry Limit')).toBeInTheDocument()
    expect(screen.getByText('Timeout')).toBeInTheDocument()
  })

  it('returns a sub-workflow and a sub-script by default, and lets each opt out', async () => {
    const sub = {
      ...step(),
      id: 'sub_1',
      type: 'sub_workflow',
      name: 'Onboarding',
      data: { workflowId: 'onboarding', workflowName: 'Onboarding' },
    }
    select(sub as never, 'script')
    const { unmount } = render(<NodeConfigPanel />)
    const workflowToggle = screen.getByRole('switch', { name: 'Return this value' })
    expect(workflowToggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('In the response as')).toBeInTheDocument()
    await userEvent.click(workflowToggle)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.export).toBe(false)
    expect(screen.getByText('Would be in the response as')).toBeInTheDocument()
    unmount()

    select(
      {
        ...step(),
        id: 'script_1',
        type: 'sub_script',
        name: 'Pricing',
        data: { scriptId: 'pricing', url: 'https://example.com' },
      } as never,
      'script',
    )
    render(<NodeConfigPanel />)
    expect(screen.getByRole('switch', { name: 'Return this value' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })
})

describe('NodeConfigPanel: the step module', () => {
  it('names the function the module must export, and refuses to close until it does', async () => {
    select(step({ code: 'export default async function other({ env }) {\n  return 1;\n}\n' }))
    render(<NodeConfigPanel />)
    expect(
      screen.getByText(
        'The function must be named `Charge_card`, the step’s name as code reads it (it is `other`).',
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close panel' }))
    expect(useWorkflowStore.getState().selectedNodeId).toBe('k3j9x_a1b2c3')
  })

  it('renames the module’s function when the step is renamed, so the two stay in step', () => {
    select(step())
    render(<NodeConfigPanel />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Charge now' } })
    fireEvent.blur(screen.getByLabelText('Name'))
    const node = useWorkflowStore.getState().nodes[0]!.data.irNode
    expect(node.name).toBe('Charge now')
    expect(node.data.code).toContain('export default async function Charge_now(')
    expect(screen.queryByText(/must be named/)).toBeNull()
  })
})

describe('StepFields', () => {
  it('still renders a step schema field it does not place by name', () => {
    const node = step()
    const schema = {
      code: { type: 'code' as const, label: 'Step Code', required: true },
      inline: { type: 'boolean' as const, label: 'Inline (no step)', default: false },
      retryLimit: { type: 'number' as const, label: 'Retry Limit' },
      region: { type: 'string' as const, label: 'Region', description: 'Where it runs.' },
    }
    render(
      <StepFields
        node={node as never}
        kind="workflow"
        scope={{
          varName: 'k3j9x_a1b2c3',
          upstream: [],
          bindings: [],
          status: 'ok',
          returned: false,
          exportKey: 'k3j9x_a1b2c3',
        }}
        schema={schema}
        onChange={vi.fn()}
        onEnlarge={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Region')).toBeInTheDocument()
    expect(screen.getByText('Where it runs.')).toBeInTheDocument()
    expect(screen.getByLabelText('Retry Limit')).toBeInTheDocument()
  })
})
