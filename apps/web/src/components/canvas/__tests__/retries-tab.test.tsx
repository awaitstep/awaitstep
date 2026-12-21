import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { NodeDefinition, WorkflowNode } from '@awaitstep/ir'
import { RetriesTab } from '../node-settings/retries-tab'

const definition = { runtime: { defaultRetries: 2 } } as unknown as NodeDefinition

function libraryNode(data: Record<string, unknown>): WorkflowNode {
  return {
    id: 'notify',
    type: 'slack_post',
    name: 'notify',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }
}

describe('a library node’s Retries tab', () => {
  it('turns Inline on, and off again by clearing the field', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <RetriesTab
        node={libraryNode({})}
        definition={definition}
        kind="workflow"
        onChange={onChange}
        errors={{}}
      />,
    )
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    expect(onChange).toHaveBeenLastCalledWith('inline', true)

    rerender(
      <RetriesTab
        node={libraryNode({ inline: true })}
        definition={definition}
        kind="workflow"
        onChange={onChange}
        errors={{}}
      />,
    )
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    // Unset rather than false: a durable node's data stays what its template reads.
    expect(onChange).toHaveBeenLastCalledWith('inline', undefined)
  })
})
