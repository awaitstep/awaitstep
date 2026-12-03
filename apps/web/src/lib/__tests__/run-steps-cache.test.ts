import { describe, expect, it } from 'vitest'
import { patchRun } from '../run-steps-cache'

describe('patchRun', () => {
  const run = (status: string) => ({ id: 'r', status, output: null, error: null, updatedAt: 'b' })
  const patch = (status: string) => ({ status, output: '1', error: null, updatedAt: 'a' })

  it.each([
    ['running', 'complete', 'complete'],
    ['running', 'paused', 'paused'],
    ['terminated', 'running', 'terminated'],
    ['terminated', 'complete', 'complete'],
  ])('a run that is %s and sent %s is %s, whichever time is later', (held, sent, shown) => {
    expect(patchRun(run(held), patch(sent))).toMatchObject({ id: 'r', status: shown })
  })

  it('patches nothing that is not held', () => {
    expect(patchRun(undefined, patch('running'))).toBeUndefined()
  })
})
