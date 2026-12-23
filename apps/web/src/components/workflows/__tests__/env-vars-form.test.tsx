// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MASKED_SECRET_VALUE } from '../../../lib/env-var-parser'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { EnvVarsForm } from '../env-vars-form'

const KEY = ['item-page', 'wf', 'env-vars']
const updateWorkflow = vi.fn()

vi.mock('../../../contexts/api-client-context', () => ({
  useApi: () => ({ updateWorkflow }),
  useApiReady: () => true,
  useQueries: () => ({
    itemPage: {
      envVars: () => ({ queryKey: KEY, queryFn: () => new Promise(() => {}), staleTime: Infinity }),
    },
  }),
}))
vi.mock('../../../contexts/editor-scope-context', () => ({
  useEditorAccess: () => ({ canEdit: true, reason: null }),
}))

const list = (...vars: { name: string; value: string }[]) => JSON.stringify(vars)
const MINE = list({ name: 'REGION', value: 'eu' })
const THEIRS = list({ name: 'REGION', value: 'eu' }, { name: 'PLAN', value: 'pro' })

let client: QueryClient

function form(shown = true) {
  return (
    <QueryClientProvider client={client}>
      <EnvVarsForm workflowId="wf" card shown={shown} onDone={() => {}} onEditedChange={() => {}} />
    </QueryClientProvider>
  )
}

/** The variables are read again, with someone else's change in them. */
async function readAgain() {
  await act(async () => {
    client.setQueryData(KEY, { envVars: THEIRS, declared: [] })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  updateWorkflow.mockReset().mockResolvedValue({})
  client = new QueryClient()
  client.setQueryData(KEY, { envVars: MINE, declared: [] })
})
afterEach(cleanup)

describe('EnvVarsForm', () => {
  it('saves against the list the draft was started from, so someone else’s change is refused, not lost', async () => {
    render(form())
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'us' } })
    // The canvas autosaves beside the open card, and the variables are read again.
    await readAgain()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(updateWorkflow).toHaveBeenCalled())
    expect(updateWorkflow.mock.calls[0]![1]).toMatchObject({ envVarsBase: MINE })
  })

  it('shows what was read last while nothing is typed', async () => {
    render(form())
    await readAgain()
    expect(screen.getAllByLabelText('Value')).toHaveLength(2)
  })

  it('covers a revealed secret once put away, and keeps no saved secret in the editor', async () => {
    useWorkflowStore.setState({ workflowId: 'wf', workflowEnvVars: [] })
    const { rerender } = render(form())
    fireEvent.change(screen.getByLabelText('Variable name'), { target: { value: 'SECRET_KEY' } })
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'typed-here' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reveal value' }))
    expect(screen.getByLabelText('Value')).toHaveProperty('type', 'text')
    rerender(form(false))
    rerender(form(true))
    expect(screen.getByLabelText('Value')).toHaveProperty('type', 'password')

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(useWorkflowStore.getState().workflowEnvVars).toEqual([
        { name: 'SECRET_KEY', value: MASKED_SECRET_VALUE },
      ]),
    )
  })
})
