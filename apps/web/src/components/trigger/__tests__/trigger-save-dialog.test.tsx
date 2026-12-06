import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useTriggerSaveStore } from '../../../stores/trigger-save-store'
import { TriggerSaveDialog } from '../trigger-save-dialog'

describe('TriggerSaveDialog', () => {
  it('declines an open question when the editor unmounts, so later saves can ask again', async () => {
    const view = render(<TriggerSaveDialog />)
    const asked = useTriggerSaveStore
      .getState()
      .ask(['The Trigger node takes over how runs start.'])
    view.unmount()
    expect(await asked).toBe(false)
    expect(useTriggerSaveStore.getState().asking).toBeNull()
  })
})
