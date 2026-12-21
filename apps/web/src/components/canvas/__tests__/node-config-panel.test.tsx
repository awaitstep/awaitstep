import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { NodeConfigPanel } from '../node-config-panel'
import { useCanvasLayoutStore } from '../../../stores/canvas-layout-store'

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
  useCanvasLayoutStore.getState().setInspectorOpen(true)
})

/** The key the Return switch's hint names after `lead`. */
function responseKey(lead: string): string | null | undefined {
  return screen.getByText(lead).querySelector('code')?.textContent
}

/** Opens a settings tab; its name may carry a problem marker after the label. */
async function openTab(label: string) {
  await userEvent.click(screen.getByRole('tab', { name: new RegExp(`^${label}`) }))
}

describe('NodeConfigPanel for a step', () => {
  it('hides retries and timeout once the step is inline, and brings them back when inline is off', async () => {
    select(step())
    render(<NodeConfigPanel />)
    await openTab('Retries')
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.inline).toBe(true)
    expect(screen.queryByRole('spinbutton', { name: 'Retries' })).toBeNull()
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    expect(screen.getByRole('spinbutton', { name: 'Retries' })).toBeInTheDocument()
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.inline).toBe(false)
  })

  it('leaving an empty Retry delay sets nothing on the step', async () => {
    select(step(), 'script')
    render(<NodeConfigPanel />)
    await openTab('Retries')
    const delay = screen.getByLabelText('Retry delay')
    fireEvent.focus(delay)
    fireEvent.blur(delay)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data).toEqual({ code: CHARGE_MODULE })
  })

  it('hides the settings on Close and keeps the node selected, even with empty code', async () => {
    select(step({ code: '' }))
    render(<NodeConfigPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(useWorkflowStore.getState().selectedNodeId).toBe('k3j9x_a1b2c3')
    expect(useCanvasLayoutStore.getState().inspectorOpen).toBe(false)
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
    const name = screen.getByLabelText('Node name')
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
    expect(screen.getByLabelText('Node name')).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: 'Delete node' })).toBeDisabled()
    expect(screen.getByLabelText('code')).toHaveAttribute('data-readonly', 'true')
    fireEvent.change(screen.getByLabelText('code'), { target: { value: 'return 2;' } })
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.code).toBe(CHARGE_MODULE)
    await openTab('Retries')
    expect(screen.getByRole('spinbutton', { name: 'Retries' })).toBeDisabled()
    expect(screen.getByRole('switch', { name: 'Inline, no step' })).toBeDisabled()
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
    await openTab('Output')
    expect(screen.queryByRole('switch', { name: 'Return this value' })).toBeNull()
    unmount()
    selectTwo('script')
    render(<NodeConfigPanel />)
    await openTab('Output')
    const toggle = screen.getByRole('switch', { name: 'Return this value' })
    expect(responseKey('Would be in the response as')).toBe('Second')
    await userEvent.click(toggle)
    expect(useWorkflowStore.getState().nodes[1]!.data.irNode.data.export).toBe(true)
    expect(screen.getByText('In the response as')).toBeInTheDocument()
    expect(screen.getByLabelText('Response key')).toHaveAttribute('placeholder', 'Second')
  })

  it('writes the response key, and says when it is not an identifier', async () => {
    selectTwo('script', { export: true })
    render(<NodeConfigPanel />)
    await openTab('Output')
    const key = screen.getByLabelText('Response key')
    fireEvent.change(key, { target: { value: 'User' } })
    fireEvent.blur(key)
    expect(useWorkflowStore.getState().nodes[1]!.data.irNode.data.exportAs).toBe('User')
    expect(responseKey('In the response as')).toBe('User')
    fireEvent.change(key, { target: { value: '2bad' } })
    fireEvent.blur(key)
    expect(screen.getByText(/cannot start with a digit/)).toBeInTheDocument()
    fireEvent.change(key, { target: { value: '' } })
    fireEvent.blur(key)
    expect(useWorkflowStore.getState().nodes[1]!.data.irNode.data).not.toHaveProperty('exportAs')
  })

  it('shows a legacy EXPORT_ name as returned, locked, with why', async () => {
    selectTwo('script')
    useWorkflowStore.setState((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === 'second'
          ? { ...n, data: { irNode: { ...n.data.irNode, name: 'EXPORT_Result' } } }
          : n,
      ),
    }))
    render(<NodeConfigPanel />)
    await openTab('Output')
    const toggle = screen.getByRole('switch', { name: 'Return this value' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    expect(responseKey('In the response as')).toBe('Result')
    expect(screen.queryByLabelText('Response key')).toBeNull()
  })

  it('hides the row for an inline step', async () => {
    selectTwo('script', { inline: true })
    render(<NodeConfigPanel />)
    await openTab('Output')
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
    await openTab('Output')
    const toggle = screen.getByRole('switch', { name: 'Return this value' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(responseKey('Would be in the response as')).toBe('Ping')
    expect(screen.queryByLabelText('Response key')).toBeNull()
    await userEvent.click(toggle)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.export).toBe(true)
    expect(screen.getByText('In the response as')).toBeInTheDocument()
    expect(screen.getByLabelText('Response key')).toHaveAttribute('placeholder', 'Ping')
  })

  it('offers the durable switch on by default in a workflow, storing only Off', async () => {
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
    await openTab('Output')
    expect(screen.queryByRole('switch', { name: 'Return this value' })).toBeNull()
    await openTab('Retries')
    const durable = screen.getByRole('switch', { name: 'Durable' })
    expect(durable).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('spinbutton', { name: 'Retries' })).toBeInTheDocument()
    expect(screen.getByLabelText('Timeout')).toBeInTheDocument()
    // Off is the only value stored; the retry policy only applies inside a step.
    await userEvent.click(durable)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.durable).toBe(false)
    expect(screen.queryByRole('spinbutton', { name: 'Retries' })).toBeNull()
    await userEvent.click(screen.getByRole('switch', { name: 'Durable' }))
    expect('durable' in useWorkflowStore.getState().nodes[0]!.data.irNode.data).toBe(false)
  })

  it('offers the durable switch off by default in a function, storing only On', async () => {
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
    await openTab('Retries')
    const durable = screen.getByRole('switch', { name: 'Durable' })
    expect(durable).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(durable)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.durable).toBe(true)
    await userEvent.click(screen.getByRole('switch', { name: 'Durable' }))
    expect('durable' in useWorkflowStore.getState().nodes[0]!.data.irNode.data).toBe(false)
  })

  it('returns a sub-workflow and a sub-script by default, and lets each opt out', async () => {
    const sub = {
      ...step(),
      id: 'sub_1',
      type: 'sub_workflow',
      name: 'Onboarding',
      data: { target: 'awaitstep', workflowId: 'onboarding' },
    }
    select(sub as never, 'script')
    // A call node's target tab reads what it picked through the query client.
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } })
    const withClient = (ui: React.ReactElement) => (
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    )
    const { unmount } = render(withClient(<NodeConfigPanel />))
    await openTab('Output')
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
        data: { target: 'awaitstep', scriptId: 'pricing', url: '/' },
      } as never,
      'script',
    )
    render(withClient(<NodeConfigPanel />))
    await openTab('Output')
    expect(screen.getByRole('switch', { name: 'Return this value' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })
})

describe('NodeConfigPanel: the step module', () => {
  it('names the function the module must export, and marks the Code tab until it does', () => {
    select(step({ code: 'export default async function other({ env }) {\n  return 1;\n}\n' }))
    render(<NodeConfigPanel />)
    expect(
      screen.getByRole('alert', {
        name: '',
      }),
    ).toHaveTextContent(
      'The function must be named `Charge_card`, the step’s name as code reads it (it is `other`).',
    )
    expect(screen.getByRole('tab', { name: /^Code/ })).toContainElement(
      screen.getByRole('img', { name: 'Has a problem' }),
    )
  })

  it('renames the module’s function when the step is renamed, so the two stay in step', () => {
    select(step())
    render(<NodeConfigPanel />)
    fireEvent.change(screen.getByLabelText('Node name'), { target: { value: 'Charge now' } })
    fireEvent.blur(screen.getByLabelText('Node name'))
    const node = useWorkflowStore.getState().nodes[0]!.data.irNode
    expect(node.name).toBe('Charge now')
    expect(node.data.code).toContain('export default async function Charge_now(')
    expect(screen.queryByText(/must be named/)).toBeNull()
  })
})

describe('NodeConfigPanel: a field that only shows for some values', () => {
  function request(data: Record<string, unknown>) {
    return {
      ...step(),
      id: 'req',
      type: 'http_request',
      name: 'Ping',
      data,
    }
  }

  it('hides Body for a GET, and shows it with its old value once the method is POST', async () => {
    select(request({ method: 'GET', url: 'https://example.com', body: '{"a":1}' }))
    render(<NodeConfigPanel />)
    expect(screen.queryByRole('tab', { name: /^Body/ })).toBeNull()
    // The hidden body keeps its value, so it can be cleared from here.
    expect(screen.getByRole('button', { name: 'Clear Body' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('combobox', { name: 'Method' }))
    await userEvent.click(screen.getByRole('option', { name: 'POST' }))

    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.method).toBe('POST')
    await openTab('Body')
    expect(screen.getByLabelText('code')).toHaveValue('{"a":1}')
  })

  it('Clear empties a hidden value', async () => {
    select(request({ method: 'GET', url: 'https://example.com', body: '{"a":1}' }))
    render(<NodeConfigPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'Clear Body' }))
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data).not.toHaveProperty('body')
    expect(screen.queryByRole('button', { name: 'Clear Body' })).toBeNull()
  })
})

describe('NodeConfigPanel: values the controls must not rewrite', () => {
  function sleepFor(duration: string) {
    return { ...step(), id: 'nap', type: 'sleep', name: 'Nap', data: { duration } }
  }

  // A short form a save refuses would look right as "30 | sec": shown as it is, the refusal makes sense.
  it.each(['2 weeks', '30s', '5 min'])(
    'shows %j, which the amount and unit can’t hold as a save takes it, as text, unchanged',
    (duration) => {
      select(sleepFor(duration))
      render(<NodeConfigPanel />)
      const field = screen.getByLabelText('Duration')
      expect(field).toHaveValue(duration)
      fireEvent.focus(field)
      fireEvent.blur(field)
      expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.duration).toBe(duration)
    },
  )

  it('shows a duration written as the canvas writes it as an amount and a unit', () => {
    select(sleepFor('30 seconds'))
    render(<NodeConfigPanel />)
    expect(screen.getByLabelText('Duration')).toHaveValue(30)
  })

  it('keeps a header’s number a number when another header is edited', async () => {
    select({
      ...step(),
      id: 'req',
      type: 'http_request',
      name: 'Ping',
      data: { method: 'GET', url: 'https://example.com', headers: { 'X-Retry': 3, Accept: 'a' } },
    })
    render(<NodeConfigPanel />)
    await openTab('Headers')
    const accept = screen.getByDisplayValue('a')
    fireEvent.change(accept, { target: { value: 'b' } })
    fireEvent.blur(accept)
    expect(useWorkflowStore.getState().nodes[0]!.data.irNode.data.headers).toEqual({
      'X-Retry': 3,
      Accept: 'b',
    })
  })
})

describe('NodeConfigPanel: a branch’s Otherwise', () => {
  function branch(branches: { label: string; condition: string }[]) {
    useWorkflowStore.setState({
      kind: 'workflow',
      selectedNodeId: 'b',
      nodes: [
        {
          id: 'b',
          type: 'branch',
          position: { x: 0, y: 0 },
          data: {
            irNode: {
              ...step(),
              id: 'b',
              type: 'branch',
              name: 'Route',
              data: { branches },
            },
          },
        },
      ],
      edges: [
        { id: 'e-a', source: 'b', target: 'x', label: 'a' },
        { id: 'e-b', source: 'b', target: 'y', label: 'b' },
      ],
    } as never)
  }

  const conditions = () =>
    useWorkflowStore.getState().nodes[0]!.data.irNode.data.branches as { label: string }[]

  it('keeps a path whose condition is emptied as a path, not Otherwise', () => {
    branch([
      { label: 'a', condition: 'x > 1' },
      { label: 'b', condition: 'x < 1' },
    ])
    render(<NodeConfigPanel />)
    const editors = screen.getAllByLabelText('code')
    fireEvent.change(editors[1]!, { target: { value: '' } })
    expect(screen.getAllByLabelText('Path name')).toHaveLength(2)
    expect(screen.getByRole('switch', { name: 'Otherwise' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  it('turning Otherwise off keeps the path and where it goes', async () => {
    branch([
      { label: 'a', condition: 'x > 1' },
      { label: 'b', condition: '' },
    ])
    render(<NodeConfigPanel />)
    await userEvent.click(screen.getByRole('switch', { name: 'Otherwise' }))
    expect(conditions()).toEqual([
      { label: 'a', condition: 'x > 1' },
      { label: 'b', condition: 'true' },
    ])
    expect(useWorkflowStore.getState().edges.map((e) => e.id)).toEqual(['e-a', 'e-b'])
  })

  it('writes no connection on a read-only version', async () => {
    const { storeWriter } = await import('../node-settings/panel-context')
    branch([{ label: 'a', condition: 'x' }])
    useWorkflowStore.setState({ readOnly: true })
    storeWriter.setOutgoing('b', () => [])
    expect(useWorkflowStore.getState().edges).toHaveLength(2)
  })
})
