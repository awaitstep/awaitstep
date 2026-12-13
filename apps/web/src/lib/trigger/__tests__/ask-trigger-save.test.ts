import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { useTriggerSaveStore } from '../../../stores/trigger-save-store'
import { askTriggerSave, type TriggerPreviewClient } from '../ask-trigger-save'
import { CHECK_FAILED_LINE } from '../save-guard'

const plain: WorkflowTrigger = { inputs: [], http: { method: 'POST' } }

function ask(client: TriggerPreviewClient, next: WorkflowTrigger | null = null) {
  return askTriggerSave({
    client,
    workflowId: 'wf-1',
    kind: 'workflow',
    saved: plain,
    next,
    edits: [],
    hasVersion: true,
  })
}

afterEach(() => useTriggerSaveStore.setState({ asking: null, waiter: null }))

describe('askTriggerSave', () => {
  it('sends nothing and asks nothing when the save leaves the trigger alone', async () => {
    const client = { previewTriggerSave: vi.fn() }
    expect(await ask(client, { ...plain })).toEqual({ proceed: true, replaceEntries: [] })
    expect(client.previewTriggerSave).not.toHaveBeenCalled()
  })

  it('goes on without asking when the server has nothing to say', async () => {
    const client = { previewTriggerSave: vi.fn(async () => ({ notices: [] })) }
    expect(await ask(client)).toEqual({ proceed: true, replaceEntries: [] })
    expect(useTriggerSaveStore.getState().asking).toBeNull()
  })

  it.each([
    ['saves on Save', true],
    ['writes nothing on Keep editing', false],
  ])('asks about a removal, and %s', async (_name, confirmed) => {
    const client = {
      previewTriggerSave: vi.fn(async () => ({
        notices: [
          {
            kind: 'trigger-removed' as const,
            inputs: 0,
            schedules: 1,
            stillImporting: [],
            unscheduled: [],
          },
        ],
      })),
    }
    const answer = ask(client)
    await vi.waitFor(() => expect(useTriggerSaveStore.getState().asking).not.toBeNull())
    useTriggerSaveStore.getState().answer(confirmed)
    expect((await answer).proceed).toBe(confirmed)
  })

  it('still lets the save go ahead when the check fails, saying so', async () => {
    const client = {
      previewTriggerSave: vi.fn(async () => {
        throw new Error('offline')
      }),
    }
    const answer = ask(client)
    await vi.waitFor(() =>
      expect(useTriggerSaveStore.getState().asking).toEqual([CHECK_FAILED_LINE]),
    )
    useTriggerSaveStore.getState().answer(true)
    expect(await answer).toEqual({ proceed: true, replaceEntries: [] })
  })

  it('declines a second save while the dialog is open', async () => {
    const client = {
      previewTriggerSave: vi.fn(async () => ({
        notices: [{ kind: 'entry-restored' as const, path: 'handlers/fetch.ts' }],
      })),
    }
    const first = ask(client)
    await vi.waitFor(() => expect(useTriggerSaveStore.getState().asking).not.toBeNull())
    expect((await ask(client)).proceed).toBe(false)
    useTriggerSaveStore.getState().answer(true)
    expect((await first).proceed).toBe(true)
  })
})
