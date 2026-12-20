import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { watchProcessGroup } from '../process-groups.js'

function fakeChild(pid: number | undefined) {
  return Object.assign(new EventEmitter(), { pid }) as unknown as ChildProcess
}

describe('watchProcessGroup', () => {
  it('reports the group from the spawn, and when the child exits on its own stops it and forgets it', () => {
    const calls: string[] = []
    const child = fakeChild(4242)
    watchProcessGroup(
      child,
      {
        started: (pid) => calls.push(`started ${pid}`),
        stopped: (pid) => calls.push(`stopped ${pid}`),
      },
      (pid) => calls.push(`ended ${pid}`),
    )
    expect(calls).toEqual(['started 4242'])
    child.emit('exit', 1, null)
    expect(calls).toEqual(['started 4242', 'ended 4242', 'stopped 4242'])
  })

  it('reports nothing for a child that never got a process', () => {
    const calls: string[] = []
    watchProcessGroup(
      fakeChild(undefined),
      { started: () => calls.push('started'), stopped: () => calls.push('stopped') },
      () => calls.push('ended'),
    )
    expect(calls).toEqual([])
  })
})
