import { beforeEach, describe, expect, it } from 'vitest'
import { useTriggerSaveStore } from '../trigger-save-store'

describe('trigger save store', () => {
  beforeEach(() => useTriggerSaveStore.getState().answer(false))

  it('resolves the ask with the answer and closes it', async () => {
    const asked = useTriggerSaveStore.getState().ask(['line'])
    expect(useTriggerSaveStore.getState().asking).toEqual(['line'])
    useTriggerSaveStore.getState().answer(true)
    expect(await asked).toBe(true)
    expect(useTriggerSaveStore.getState().asking).toBeNull()
  })

  it('declines a second ask while one is open, and asks again once it is answered', async () => {
    const first = useTriggerSaveStore.getState().ask(['a'])
    expect(await useTriggerSaveStore.getState().ask(['b'])).toBe(false)
    // What the dialog's unmount does: the open ask is declined.
    useTriggerSaveStore.getState().answer(false)
    expect(await first).toBe(false)
    const again = useTriggerSaveStore.getState().ask(['c'])
    expect(useTriggerSaveStore.getState().asking).toEqual(['c'])
    useTriggerSaveStore.getState().answer(true)
    expect(await again).toBe(true)
  })
})
