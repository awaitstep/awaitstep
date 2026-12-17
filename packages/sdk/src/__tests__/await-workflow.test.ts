import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkflowContext, type WorkflowHost, type WorkflowStatus } from '../runtime.js'

/**
 * A host whose clock moves only when the run sleeps, and whose child reports
 * the given statuses one read at a time (the last one from then on).
 */
function clockHost(statuses: WorkflowStatus[]) {
  let now = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const steps: string[] = []
  const configs: unknown[] = []
  const sleeps: number[] = []
  let reads = 0
  const host = {
    do: (name: string, config: unknown, fn: () => unknown) => {
      steps.push(name)
      configs.push(config)
      return Promise.resolve(fn())
    },
    sleep: (_name: string, ms: number) => {
      sleeps.push(ms)
      now += ms
      return Promise.resolve()
    },
    workflowStatus: () => Promise.resolve(statuses[Math.min(reads++, statuses.length - 1)]!),
  } as unknown as WorkflowHost
  const flow = createWorkflowContext({ env: {}, event: { payload: {}, timestamp: new Date(0), instanceId: 'run-1' }, host }) // prettier-ignore
  return { flow, steps, configs, sleeps }
}

const running: WorkflowStatus = { status: 'running' }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('awaitWorkflow', () => {
  it('reads again with a growing gap until the child ends, and gives its output', async () => {
    const { flow, steps, sleeps } = clockHost([
      running,
      running,
      { status: 'complete', output: { id: 7 } },
    ])
    await expect(
      flow.awaitWorkflow('Child (c1)--await', 'i-1', { workflow: 'child', timeout: '1 hour' }),
    ).resolves.toEqual({ id: 7 })
    // The deadline is counted from the first check's time: no step of its own.
    expect(steps).toEqual([
      'Child (c1)--await [check 1]',
      'Child (c1)--await [check 2]',
      'Child (c1)--await [check 3]',
    ])
    expect(sleeps).toEqual([5_000, 10_000])
  })

  it('gives up once the time to wait has passed, failing a step of the node’s own', async () => {
    const { flow, steps, configs, sleeps } = clockHost([running])
    await expect(
      flow.awaitWorkflow('w--await', 'i-1', { workflow: 'child', timeout: '1 minute' }),
    ).rejects.toThrow('Gave up after 1 minute: the workflow it called is still running')
    // The run's page shows the node as where the run stopped, and the failure is not tried again.
    expect(steps.at(-1)).toBe('w--await [failed]')
    expect(configs.at(-1)).toEqual({ retries: { limit: 0, delay: 0 } })
    // 5 + 10 + 20 seconds, then the 25 left of the minute.
    expect(sleeps).toEqual([5_000, 10_000, 20_000, 25_000])
  })

  it('waits 5 minutes when the node sets no time', async () => {
    const { flow, sleeps } = clockHost([running])
    await expect(flow.awaitWorkflow('w--await', 'i-1', { workflow: 'child' })).rejects.toThrow(
      'after 5 minutes',
    )
    expect(sleeps.reduce((a, b) => a + b, 0)).toBe(5 * 60_000)
  })

  it('fails with the child’s own error when it fails', async () => {
    const { flow, steps } = clockHost([
      running,
      { status: 'errored', error: { message: 'card declined' } },
    ])
    await expect(
      flow.awaitWorkflow('w--await', 'i-1', { workflow: 'child', timeout: '1 hour' }),
    ).rejects.toThrow('card declined')
    expect(steps.at(-1)).toBe('w--await [failed]')
  })

  it('keeps a long wait to about 500 reads', async () => {
    const { flow, steps, sleeps } = clockHost([running])
    await expect(
      flow.awaitWorkflow('w--await', 'i-1', { workflow: 'child', timeout: '30 days' }),
    ).rejects.toThrow('Gave up')
    // 30 days / 500 reads is a gap of 86.4 minutes, longer than the usual 5-minute cap.
    expect(Math.max(...sleeps)).toBe((30 * 24 * 60 * 60_000) / 500)
    expect(steps.length).toBeLessThan(520)
  })
})
