import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useIdeLayoutStore } from '../../../stores/ide-layout-store'
import { useIdeStore } from '../../../stores/ide-store'
import { useIdeStepsStore } from '../../../stores/ide-steps-store'
import { useWorkflowStore } from '../../../stores/workflow-store'
import type { CreateStepOutcome } from '../../../lib/ide/step-create'
import { StepsView } from '../steps-view'
import { irNode, loadGraph, SyncHarness } from './fixtures/step-sync'

vi.mock('../../../hooks/use-switch-view', () => ({ useSwitchView: () => vi.fn() }))
const scope = vi.hoisted(() => ({ canInstall: true }))
vi.mock('../../../contexts/editor-scope-context', () => ({
  useItemSlugs: () => ({ org: 'acme', project: 'p', workspace: 'sales' }),
  // No scope: every field is drawn by its type, never by an extension's control.
  useEditorScope: () => null,
}))
vi.mock('../../workspaces/use-workspace-scope', () => ({
  useWorkspaceScope: () => ({ orgManager: scope.canInstall }),
}))
vi.mock('../../resources/marketplace-dialog', () => ({
  MarketplaceDialog: ({ org, onClose }: { org: string; onClose: () => void }) => (
    <div role="dialog" aria-label="Marketplace">
      Marketplace for {org}
      <form aria-label="Marketplace search">
        <button type="submit">Search</button>
      </form>
      <button type="button" onClick={onClose}>
        Close marketplace
      </button>
    </div>
  ),
}))
vi.mock('../../../contexts/node-registry-context', async () => {
  const { templateRegistry } = await import('./fixtures/template-nodes')
  return {
    useNodeRegistry: () => templateRegistry(),
    useNodeCatalogue: () => ({ isLoading: false }),
  }
})

function setup(canEdit = true, onCreateStep = created()) {
  render(
    <SyncHarness>
      <StepsView
        onEscape={vi.fn()}
        canEdit={canEdit}
        readOnlyMessage={canEdit ? null : 'You can view this workflow but not edit it.'}
        onUndoGraphEdit={vi.fn(() => false)}
        onCreateStep={onCreateStep}
      />
    </SyncHarness>,
  )
  return { onCreateStep }
}

function created() {
  return vi.fn((): CreateStepOutcome => ({
    status: 'created',
    nodeId: 'say_hello',
    path: null,
  }))
}

function targetInput() {
  const field = screen.getByText('Who to greet').closest('div')!.parentElement!
  return within(field).getByRole('textbox')
}

async function openCustom(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Add step' }))
  await user.click(screen.getByRole('tab', { name: 'Custom node' }))
}

beforeEach(() => {
  scope.canInstall = true
  useIdeStore.getState().resetSession()
  useIdeStepsStore.getState().reset()
  useIdeLayoutStore.setState({ sideBarTab: 'steps' })
  useWorkflowStore.getState().reset()
  loadGraph(
    [
      // It returns a value, so a field after it may read it.
      irNode('sample', 'Sample step', 'step', {
        code: 'export default async function sample() {\n  return { team: "ops" }\n}\n',
      }),
      irNode('next', 'Next'),
    ],
    [{ id: 'e1', source: 'sample', target: 'next' }],
  )
})

describe('Add → Custom node', () => {
  it('creates it after the chosen step with the fields entered', async () => {
    const user = userEvent.setup()
    const { onCreateStep } = setup()
    await openCustom(user)
    await user.click(screen.getByRole('button', { name: /Say hello/ }))
    await user.type(targetInput(), 'ops')
    await user.click(screen.getByRole('switch', { name: 'Run inline' }))
    await user.click(screen.getByRole('button', { name: 'Add node' }))
    await waitFor(() =>
      expect(onCreateStep).toHaveBeenCalledWith({ after: 'sample' }, 'Say hello', 'say_hello', {
        type: 'custom:hello',
        data: { greeting: 'Hello', target: 'ops', inline: true },
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // No file to focus: the node is selected instead.
    expect(useIdeStore.getState().editorFocusRequested).toBe(false)
  })

  it('offers no Add to someone who cannot edit', () => {
    setup(false)
    expect(screen.getByRole('button', { name: 'Add step' })).toBeDisabled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('saves a field typed just before Enter submits', async () => {
    const user = userEvent.setup()
    const { onCreateStep } = setup()
    await openCustom(user)
    await user.click(screen.getByRole('button', { name: /Say hello/ }))
    await user.type(targetInput(), 'ops{Enter}')
    await waitFor(() =>
      expect(onCreateStep).toHaveBeenCalledWith({ after: 'sample' }, 'Say hello', 'say_hello', {
        type: 'custom:hello',
        data: { greeting: 'Hello', target: 'ops' },
      }),
    )
  })

  it('keeps the picked node and says why when the add is refused', async () => {
    const user = userEvent.setup()
    const onCreateStep = vi.fn((): CreateStepOutcome => ({
      status: 'refused',
      reason: 'That step is not in this version any more.',
    }))
    setup(true, onCreateStep)
    await openCustom(user)
    await user.click(screen.getByRole('button', { name: /Resend/ }))
    await user.click(screen.getByRole('button', { name: 'Add node' }))
    expect(
      await screen.findByText('That step is not in this version any more.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled()
  })
})

describe('Add → Custom node with required fields', () => {
  it('waits for every required field, naming what is left', async () => {
    const user = userEvent.setup()
    const { onCreateStep } = setup()
    await openCustom(user)
    await user.click(screen.getByRole('button', { name: /Say hello/ }))
    expect(screen.getByRole('button', { name: 'Add node' })).toBeDisabled()
    expect(screen.getByText('Fill in Who to greet')).toBeInTheDocument()
    // No "Required" on a field nobody has touched; Enter doesn't insert.
    expect(screen.queryByText('Required')).toBeNull()
    await user.type(targetInput(), '{Enter}')
    expect(onCreateStep).not.toHaveBeenCalled()
    // Typed and cleared: it says so.
    await user.type(targetInput(), 'x{Backspace}')
    await user.tab()
    expect(await screen.findByText('Required')).toBeInTheDocument()
    await user.type(targetInput(), 'ops')
    await user.tab()
    await waitFor(() => expect(screen.queryByText('Required')).toBeNull())
    expect(screen.getByRole('button', { name: 'Add node' })).toBeEnabled()
    expect(screen.queryByText(/^Fill in/)).toBeNull()
  })

  it('counts blank text as empty', async () => {
    const user = userEvent.setup()
    setup()
    await openCustom(user)
    await user.click(screen.getByRole('button', { name: /Say hello/ }))
    await user.type(targetInput(), '   ')
    expect(screen.getByRole('button', { name: 'Add node' })).toBeDisabled()
  })
})

describe('Add → Custom node on a branch arm', () => {
  it('keeps the arm chosen from a row menu while the node is picked and filled in', async () => {
    loadGraph()
    const user = userEvent.setup()
    const { onCreateStep } = setup()
    await user.click(screen.getByRole('button', { name: 'Step actions for Paid?' }))
    await user.hover(screen.getByRole('menuitem', { name: 'Add to a branch' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Into paid' }))
    expect(screen.getByText('In paid, before Ship order')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Custom node' }))
    await user.click(screen.getByRole('button', { name: /Say hello/ }))
    expect(screen.getByText('In paid, before Ship order')).toBeInTheDocument()
    await user.type(targetInput(), 'ops')
    await user.click(screen.getByRole('button', { name: 'Add node' }))
    await waitFor(() =>
      expect(onCreateStep).toHaveBeenCalledWith(
        { after: 'check', edgeId: 'e3' },
        'Say hello',
        'say_hello',
        { type: 'custom:hello', data: { greeting: 'Hello', target: 'ops' } },
      ),
    )
  })
})

describe('Add → picking a branch on the map', () => {
  it('goes back to the form with the name kept, and adds the step in that branch', async () => {
    loadGraph()
    const user = userEvent.setup()
    const { onCreateStep } = setup()
    await user.click(screen.getByRole('button', { name: 'Add step' }))
    await user.type(screen.getByRole('textbox', { name: 'Step name' }), 'Thank them')
    await user.click(screen.getByRole('button', { name: 'Put it in a branch' }))
    await user.click(screen.getByRole('button', { name: 'Add here: In late, before Wait 2 days' }))
    expect(screen.getByRole('textbox', { name: 'Step name' })).toHaveValue('Thank them')
    expect(screen.getByText('In late, before Wait 2 days')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add step' }))
    await waitFor(() =>
      expect(onCreateStep).toHaveBeenCalledWith(
        { after: 'check', edgeId: 'e4' },
        'Thank them',
        'thank_them',
      ),
    )
  })
})

describe('Add → Custom node → Browse marketplace', () => {
  it('is not offered to someone who may not install nodes', async () => {
    scope.canInstall = false
    const user = userEvent.setup()
    setup()
    await openCustom(user)
    expect(screen.queryByRole('button', { name: 'Browse marketplace' })).toBeNull()
  })
})

describe('Add → Custom node with an expression', () => {
  it('waits for a valid expression naming a step before the new node', async () => {
    const user = userEvent.setup()
    const { onCreateStep } = setup()
    await openCustom(user)
    await user.click(screen.getByRole('button', { name: /Say hello/ }))
    const insert = screen.getByRole('button', { name: 'Add node' })

    // The field reports a change after its short debounce.
    fireEvent.change(targetInput(), { target: { value: '{{}}' } })
    expect(
      await screen.findByText(
        '“{{}}” isn’t a valid expression. Use {{step.field}}, {{inputs.name}}, {{event.payload.field}} or {{env.NAME}}.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Fix the expression in Who to greet')).toBeInTheDocument()
    expect(insert).toBeDisabled()

    // Placed after "Sample step", "Next" runs after it.
    fireEvent.change(targetInput(), { target: { value: '{{Next.team}}' } })
    expect(
      await screen.findByText('“Next” runs after this node. Use a step that runs before it.'),
    ).toBeInTheDocument()
    expect(insert).toBeDisabled()

    fireEvent.change(targetInput(), { target: { value: '{{Sample_step.team}}' } })
    await waitFor(() => expect(insert).toBeEnabled())
    expect(screen.queryByText(/runs after this node/)).toBeNull()
    await user.click(insert)
    await waitFor(() => expect(onCreateStep).toHaveBeenCalled())
  })
})
