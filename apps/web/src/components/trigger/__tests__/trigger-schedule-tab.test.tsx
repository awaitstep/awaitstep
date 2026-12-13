import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { TriggerScheduleTab } from '../trigger-schedule-tab'

let saved: WorkflowTrigger | null = null

function Harness({ initial }: { initial: WorkflowTrigger }) {
  const [trigger, setTrigger] = useState(initial)
  function handleChange(next: WorkflowTrigger) {
    saved = next
    setTrigger(next)
  }
  return (
    <TriggerScheduleTab trigger={trigger} problems={[]} readOnly={false} onChange={handleChange} />
  )
}

describe('the Trigger node’s schedules', () => {
  it('shows when a schedule fires next, what is wrong with one, and takes its params', async () => {
    render(
      <Harness
        initial={{ inputs: [], schedules: [{ cron: '0 8 * * *', timezone: 'Europe/Amsterdam' }] }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Timezone: Europe/Amsterdam' })).toBeVisible()
    expect(screen.getByText(/^Next: .*08:00/)).toBeVisible()

    const cron = screen.getByRole('textbox', { name: 'Schedule 1' })
    await userEvent.clear(cron)
    await userEvent.type(cron, '0 8 * * 0')
    expect(screen.getByRole('alert')).toHaveTextContent('1 is Sunday')
    await userEvent.clear(cron)
    await userEvent.type(cron, '0 8 * * MON')
    expect(screen.queryByRole('alert')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Params' }))
    const params = screen.getByRole('textbox', { name: 'Schedule 1 params' })
    await userEvent.type(params, '{{"shift":')
    expect(screen.getByText('This is not JSON yet.')).toBeVisible()
    await userEvent.type(params, '"day"}')
    expect(saved?.schedules).toEqual([
      { cron: '0 8 * * MON', timezone: 'Europe/Amsterdam', params: { shift: 'day' } },
    ])
  })

  it('shows each schedule its own params after the one above it is removed', async () => {
    render(
      <Harness
        initial={{
          inputs: [],
          schedules: [
            { cron: '0 8 * * *', params: { shift: 'day' } },
            { cron: '0 20 * * *', params: { shift: 'night' } },
          ],
        }}
      />,
    )
    // Typed text, not yet JSON, on the first row.
    await userEvent.type(screen.getByRole('textbox', { name: 'Schedule 1 params' }), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Remove 0 8 * * *' }))
    expect(screen.getByRole('textbox', { name: 'Schedule 1' })).toHaveValue('0 20 * * *')
    const params = screen.getByRole('textbox', { name: 'Schedule 1 params' })
    expect(JSON.parse((params as HTMLTextAreaElement).value)).toEqual({ shift: 'night' })
  })

  it('adds a schedule, and removing the last one drops schedules from the trigger', async () => {
    render(<Harness initial={{ inputs: [], http: { method: 'POST' } }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Add schedule' }))
    expect(saved?.schedules).toEqual(['0 9 * * *'])
    await userEvent.click(screen.getByRole('button', { name: 'Remove 0 9 * * *' }))
    expect(saved).toEqual({ inputs: [], http: { method: 'POST' } })
  })
})
