import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EndedRun } from '../lib/ended-runs.js'
import { createLocalRunQueue, END_READ_WAITS } from '../lib/local-run-queue.js'

const run = (runId: string, connectionId = 'conn-1', workflowId = 'wf-1'): EndedRun => ({
  runId,
  workflowId,
  organizationId: 'org-1',
  connectionId,
})

describe('the queue of an install with only its own process', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads a run after the first wait, and is done when the read is', async () => {
    const queue = createLocalRunQueue()
    const read = vi.fn().mockResolvedValue(true)
    const done = queue.add(run('r-1'), read)
    await vi.advanceTimersByTimeAsync(END_READ_WAITS[0]! - 1)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(read).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['is not done', () => Promise.resolve(false)],
    ['throws', () => Promise.reject(new Error('down'))],
  ])('tries a read that %s again after each wait, and then lets the run go', async (_w, answer) => {
    const queue = createLocalRunQueue()
    const read = vi.fn().mockImplementation(answer)
    const done = queue.add(run('r-1'), read)
    await vi.advanceTimersByTimeAsync(4_000)
    expect(read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10_000)
    await done
    expect(read).toHaveBeenCalledTimes(END_READ_WAITS.length)
  })

  it('takes a run that is waiting already only once, and again once it is done', async () => {
    const queue = createLocalRunQueue()
    const read = vi.fn().mockResolvedValue(true)
    void queue.add(run('r-1'), read)
    await queue.add(run('r-1'), read)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(1)
    void queue.add(run('r-1'), read)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads one account’s runs at its pace, and holds up no other account’s', async () => {
    const queue = createLocalRunQueue({ perMinute: 60 })
    const read = vi.fn().mockResolvedValue(true)
    const other = vi.fn().mockResolvedValue(true)
    for (let n = 0; n < 30; n++) void queue.add(run(`r-${n}`), read)
    void queue.add(run('r-other', 'conn-2'), other)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(1)
    expect(other).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(read).toHaveBeenCalledTimes(11)
    await vi.advanceTimersByTimeAsync(19_000)
    expect(read).toHaveBeenCalledTimes(30)
  })

  it('refuses a run past its account’s limit of waiting ones, and no other account’s', async () => {
    const queue = createLocalRunQueue({ limit: 2 })
    const read = vi.fn().mockResolvedValue(true)
    void queue.add(run('r-1'), read)
    void queue.add(run('r-2', 'conn-1', 'wf-2'), read)
    await expect(queue.add(run('r-3', 'conn-1', 'wf-3'), read)).rejects.toThrow(
      /account’s ended runs/,
    )
    void queue.add(run('r-other', 'conn-2'), read)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('refuses a workflow more than its share of its account’s places, which its others keep', async () => {
    const queue = createLocalRunQueue({ limit: 4 })
    const read = vi.fn().mockResolvedValue(true)
    void queue.add(run('r-1'), read)
    void queue.add(run('r-2'), read)
    await expect(queue.add(run('r-3'), read)).rejects.toThrow(/workflow’s ended runs/)
    void queue.add(run('r-other', 'conn-1', 'wf-2'), read)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('takes runs again once those before them are read', async () => {
    const queue = createLocalRunQueue({ limit: 1 })
    const read = vi.fn().mockResolvedValue(true)
    void queue.add(run('r-1'), read)
    await vi.advanceTimersByTimeAsync(1_000)
    void queue.add(run('r-2'), read)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('lets go of a run whose read never came back, once it is past its time', async () => {
    // A runtime that cuts work off leaves a run held with nothing reading it.
    const queue = createLocalRunQueue({ waits: [1_000], limit: 1 })
    void queue.add(run('r-1'), () => new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    await expect(queue.add(run('r-2'), vi.fn())).rejects.toThrow(/Too many/)
    await vi.advanceTimersByTimeAsync(60_000)
    const read = vi.fn().mockResolvedValue(true)
    void queue.add(run('r-2'), read)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('stops reading an account that can’t be read until its rest is over, and no other account’s', async () => {
    const queue = createLocalRunQueue()
    const read = vi.fn().mockResolvedValue({ restMs: 60_000 })
    const other = vi.fn().mockResolvedValue(true)
    const waiting = [0, 1, 2, 3, 4].map((n) => queue.add(run(`r-${n}`), read))
    void queue.add(run('r-other', 'conn-2'), other)
    await vi.advanceTimersByTimeAsync(20_000)
    // The read that found out was the last: the rest were let go of unread, and none tried again.
    await Promise.all(waiting)
    expect(read).toHaveBeenCalledTimes(1)
    expect(other).toHaveBeenCalledTimes(1)
    // Nor is one that ends meanwhile taken, though another account came by since.
    void queue.add(run('r-third', 'conn-3'), other)
    await expect(queue.add(run('r-new'), read)).rejects.toThrow('not being read for now')
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(41_000)
    read.mockResolvedValue(true)
    void queue.add(run('r-later'), read)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('keeps an account’s pace when its runs come one after another', async () => {
    // Nothing waits between them, and the second still may not be read at once.
    const queue = createLocalRunQueue({ waits: [0], perMinute: 6 })
    const read = vi.fn().mockResolvedValue(true)
    await queue.add(run('r-1'), read)
    void queue.add(run('r-other', 'conn-2'), read)
    void queue.add(run('r-2'), read)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(3)
  })
})
