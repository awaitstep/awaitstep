import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../../workflow-detail/deploy-body', () => ({
  DeployBody: ({ workflowId, onCancel }: { workflowId: string; onCancel?: () => void }) => (
    <button onClick={onCancel}>Cancel {workflowId}</button>
  ),
}))

import { useDeployDialogStore } from '../../../stores/deploy-dialog-store'
import { DeployDialogHost } from '../deploy-dialog'

function openDeploy(workflowId: string) {
  act(() => useDeployDialogStore.getState().openDeploy(workflowId))
}

beforeEach(() => {
  useDeployDialogStore.setState({ workflowId: null, open: false, hosts: 0 })
})

describe('DeployDialogHost', () => {
  it('closes on Cancel, staying in the editor', async () => {
    render(<DeployDialogHost workflowId="wf-1" />)
    openDeploy('wf-1')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel wf-1' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not come back when the editor is left with it open and opened again', () => {
    const { unmount } = render(<DeployDialogHost workflowId="wf-1" />)
    openDeploy('wf-1')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    unmount()
    render(<DeployDialogHost workflowId="wf-1" />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not open later when the editor was left while it was saving', () => {
    openDeploy('wf-1')
    render(<DeployDialogHost workflowId="wf-1" />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('never opens one workflow’s deploy over another', () => {
    render(<DeployDialogHost workflowId="wf-2" />)
    openDeploy('wf-1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
