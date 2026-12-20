import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowProvider } from '@awaitstep/codegen'
import { canFlush, flushTracker } from '../lib/run-flush.js'
import { reportClaimsOf } from '../lib/run-report-token.js'

const of = (target: Partial<Parameters<typeof flushTracker>[2]['target']> = {}) => ({
  organizationId: 'org-1',
  workflowId: 'wf-1',
  kind: 'workflow',
  target: {
    connectionId: 'conn-1' as string | null,
    instanceId: 'run-42',
    reportKey: 'dep-1' as string | null,
    live: {
      versionId: 'v-1' as string | null,
      versionNumber: 1 as number | null,
      serviceUrl: 'https://wf-1.example.workers.dev',
      settings: null,
    },
    ...target,
  } as Parameters<typeof flushTracker>[2]['target'],
})
const reports = { url: 'https://api.example.com/api/run-reports', secret: 'a-test-secret' }
const deps = { reports, publicFetch: undefined }

describe('asking a run’s tracker to deliver now', () => {
  const flushRun = vi.fn(async () => true)
  const flushOwnRun = vi.fn(async () => true)
  const provider = (more: Partial<WorkflowProvider>) =>
    ({ name: 'p', flushRun, ...more }) as unknown as WorkflowProvider

  beforeEach(() => {
    flushRun.mockClear()
    flushOwnRun.mockClear()
    flushOwnRun.mockResolvedValue(true)
  })

  it('calls the run’s own Worker with a token made for the deploy that is live there', async () => {
    await flushTracker(deps, provider({ runUrl: (url: string) => url } as never), of())
    expect(flushRun).toHaveBeenCalledTimes(1)
    const [request] = flushRun.mock.calls[0] as unknown as [{ instanceId: string; token: string }]
    expect(request.instanceId).toBe('run-42')
    expect(reportClaimsOf(request.token.split('.')[0]!)).toMatchObject({
      organizationId: 'org-1',
      workflowId: 'wf-1',
      connectionId: 'conn-1',
      key: 'dep-1',
    })
  })

  // What answers at a function's URL is its own code: a request there would run it, and be reported back
  // as a call no one made. Its deploy has a key too, since it reports its own calls.
  it('never calls a function’s Worker', async () => {
    const callable = provider({ runUrl: (url: string) => url } as never)
    await flushTracker(deps, callable, {
      ...of({ instanceId: 'call_abcdefghijkl' }),
      kind: 'script',
    })
    expect(flushRun).not.toHaveBeenCalled()
  })

  // A provider whose own runtime hosts the trackers is asked for the run itself: there is no Worker of the
  // workflow's to call, and no deploy's token to sign with.
  it('asks a provider that tracks its runs itself, by the run, with nothing signed', async () => {
    const tracks = provider({ tracksRuns: true, flushOwnRun })
    // Also where this install reports nowhere, and where no deploy of the workflow has a key.
    await flushTracker({ reports: undefined, publicFetch: undefined }, tracks, of({ reportKey: null })) // prettier-ignore
    expect(flushOwnRun).toHaveBeenCalledWith({
      organizationId: 'org-1',
      workflowId: 'wf-1',
      instanceId: 'run-42',
    })
    expect(flushRun).not.toHaveBeenCalled()
  })

  it('never fails for such a provider, and asks nothing for a run on no account or a provider with no way to ask', async () => {
    flushOwnRun.mockRejectedValueOnce(new Error('the runtime is away'))
    await expect(
      flushTracker(deps, provider({ tracksRuns: true, flushOwnRun }), of()),
    ).resolves.toBeUndefined()
    // Nor for one that throws before it has anything to await.
    const throws = () => {
      throw new Error('no such runtime')
    }
    await expect(
      flushTracker(deps, provider({ tracksRuns: true, flushOwnRun: throws as never }), of()),
    ).resolves.toBeUndefined()
    flushOwnRun.mockClear()
    await flushTracker(
      deps,
      provider({ tracksRuns: true, flushOwnRun }),
      of({ connectionId: null }),
    )
    expect(flushOwnRun).not.toHaveBeenCalled()
    // It tracks its runs: the workflow's own Worker is not called in its place.
    await flushTracker(deps, provider({ tracksRuns: true }), of())
    expect(flushRun).not.toHaveBeenCalled()
  })

  it.each([
    ['a Worker of the workflow’s to call', { flushRun }, true],
    ['its own runtime to ask', { tracksRuns: true, flushOwnRun, flushRun: undefined }, true],
    ['neither', { flushRun: undefined }, false],
    // It tracks its runs: a Worker's route is not its way.
    ['only the other provider’s way', { tracksRuns: true, flushRun }, false],
  ] as Array<[string, Partial<WorkflowProvider>, boolean]>)(
    'says whether a provider can be asked at all: one with %s',
    (_, more, expected) => {
      expect(canFlush(provider(more))).toBe(expected)
    },
  )
})
