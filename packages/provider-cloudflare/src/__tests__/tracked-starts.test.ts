import { describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))
// The path the emitted bundle reaches the tracker's rules by.
vi.mock('#awaitstep/run-tracker/index', () => import('@awaitstep/sdk'))

const { trackedHandlers } = await import('../runtime/tracker/run-tracker-object.js')

interface Binding {
  createBatch(batch: unknown): Promise<unknown>
  deleteBatch(ids: string[]): Promise<unknown>
}

const refused = { index: 1, code: 1, message: 'already exists' }

/** Runs `use` in a scheduled handler, and says which runs' trackers were told of a start. */
async function handled(use: (workflow: Binding) => Promise<unknown>) {
  const told: string[] = []
  const env = {
    WORKFLOW: {
      createBatch: async (batch: unknown) =>
        Array.isArray(batch)
          ? [{ id: 'a' }, { id: 'b' }]
          : { created: [{ id: 'a' }, { id: 'b' }], errors: [refused] },
      deleteBatch: async (ids: string[]) => ({ deleted: ids.map((id) => ({ id })), errors: [] }),
    },
    AWAITSTEP_RUN_TRACKER: {
      idFromName: (name: string) => name,
      get: () => ({ events: async (run: { runId: string }) => void told.push(run.runId) }),
    },
  }
  const handlers = trackedHandlers(
    { scheduled: (_event: unknown, given: { WORKFLOW: Binding }) => use(given.WORKFLOW) },
    'workflow',
  )
  const scheduled = handlers.scheduled as (event: unknown, env: unknown) => Promise<unknown>
  return { answer: await scheduled({}, env), told }
}

describe('a handler that starts many runs at once', () => {
  it.each([
    ['a list', [{}, {}], [{ id: 'a' }, { id: 'b' }]],
    ['a count', { count: 3 }, { created: [{ id: 'a' }, { id: 'b' }], errors: [refused] }],
  ])(
    'records every run it created from %s, and gets the platform’s answer',
    async (_, batch, answer) => {
      const result = await handled((workflow) => workflow.createBatch(batch))
      expect(result).toEqual({ answer, told: ['a', 'b'] })
    },
  )

  it('can delete runs', async () => {
    const { answer } = await handled((workflow) => workflow.deleteBatch(['a']))
    expect(answer).toEqual({ deleted: [{ id: 'a' }], errors: [] })
  })
})
