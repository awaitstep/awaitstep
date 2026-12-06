import { describe, expect, it, vi } from 'vitest'
import ts from 'typescript'
import { cloudflareHostHelper } from '../../codegen/runtime-module.js'

// The host a generated workflow runs on, where the Worker that runs its code keeps the run's journal: an
// inline node's marks go to that Worker through the step object, and nothing about them can fail the run.
// The helper is emitted as source, so it is compiled here and called as the bundle calls it.

type Mark = (name: string, what: string, error?: { name: string; message: string }) => unknown

function hostOver(mark: Mark | undefined) {
  const js = ts.transpileModule(cloudflareHostHelper(true), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  const make = new Function('createAwaitstepPlatform', `${js}\nreturn createAwaitstepHost`)(
    () => ({}),
  ) as (step: unknown, env: unknown) => { mark(name: string, what: string, error?: unknown): void }
  return make({ mark }, {})
}

describe('an inline node’s marks, where the host Worker keeps the journal', () => {
  it('go to the step object, an error as its name and message only', () => {
    const mark = vi.fn<Mark>()
    const host = hostOver(mark)
    host.mark('Tidy', 'start')
    host.mark('Tidy', 'failed', new TypeError('no such order'))
    host.mark('Tidy', 'failed', 'a string')
    host.mark('Tidy', 'failed', null)
    expect(mark.mock.calls).toEqual([
      ['Tidy', 'start', undefined],
      ['Tidy', 'failed', { name: 'TypeError', message: 'no such order' }],
      ['Tidy', 'failed', { name: 'Error', message: 'a string' }],
      ['Tidy', 'failed', { name: 'Error', message: 'null' }],
    ])
  })

  it('still mark the node as failed for a thrown value that cannot be read', () => {
    const mark = vi.fn<Mark>()
    const unreadable = {
      get name(): string {
        throw new Error('no')
      },
    }
    const unprintable = {
      toString() {
        throw new Error('no')
      },
    }
    const host = hostOver(mark)
    host.mark('Tidy', 'failed', unreadable)
    host.mark('Tidy', 'failed', unprintable)
    expect(mark.mock.calls).toEqual([
      ['Tidy', 'failed', { name: 'Error', message: '' }],
      ['Tidy', 'failed', { name: 'Error', message: '' }],
    ])
  })

  it.each<[string, Mark | undefined]>([
    ['throws', () => { throw new Error('refused') }], // prettier-ignore
    ['answers with a failure', () => Promise.reject(new Error('refused'))],
    ['has no such call', undefined],
  ])('never fail the run when the step object %s', async (_, mark) => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      expect(() => hostOver(mark).mark('Tidy', 'end')).not.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('has no such call where the code keeps its own journal', () => {
    expect(cloudflareHostHelper()).not.toContain('mark(')
  })
})
