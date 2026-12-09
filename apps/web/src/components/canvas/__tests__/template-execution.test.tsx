import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { WorkflowNode } from '@awaitstep/ir'
import { TemplateExecution } from '../template-execution'

function node(data: Record<string, unknown> = {}): WorkflowNode {
  return {
    id: 'route',
    type: 'custom:lead',
    name: 'Route lead',
    position: { x: 0, y: 0 },
    version: '1.0.1',
    provider: 'cloudflare',
    data,
  }
}

describe('TemplateExecution', () => {
  it('turns Inline on, and off again by clearing the field', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <TemplateExecution node={node()} runtime={undefined} onChange={onChange} />,
    )
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    expect(onChange).toHaveBeenLastCalledWith('inline', true)
    rerender(
      <TemplateExecution node={node({ inline: true })} runtime={undefined} onChange={onChange} />,
    )
    expect(screen.queryByText(/Runs as a step/)).toBeNull()
    await userEvent.click(screen.getByRole('switch', { name: 'Inline, no step' }))
    expect(onChange).toHaveBeenLastCalledWith('inline', undefined)
  })
})
