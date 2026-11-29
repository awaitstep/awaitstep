import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmRefusal, withConfirm } from '../confirm-gate'
import { useConfirmStore } from '../../stores/confirm-store'

const REFUSAL = {
  code: 'CONFIRM_REQUIRED',
  message: 'Confirm it’s you first',
  ways: { authenticator: true, passkey: false },
}

beforeEach(() => {
  useConfirmStore.setState({ asking: null, waiters: [] })
  // The dialog only ever opens in a browser.
  vi.stubGlobal('window', {})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('confirmRefusal', () => {
  it.each([
    [REFUSAL, { authenticator: true, passkey: false }],
    [
      { code: 'CONFIRM_REQUIRED', ways: { passkey: true } },
      { authenticator: false, passkey: true },
    ],
    [{ code: 'CONFIRM_REQUIRED' }, null],
    [{ code: 'CONFIRM_REQUIRED', ways: { authenticator: 'yes' } }, null],
    [{ code: 'FORBIDDEN', ways: { authenticator: true } }, null],
    [null, null],
    ['Forbidden', null],
  ])('reads %j', (body, expected) => {
    expect(confirmRefusal(body)).toEqual(expected)
  })
})

describe('withConfirm', () => {
  it('passes an answer through without asking', async () => {
    const call = vi.fn().mockResolvedValue({ data: 1, error: null })
    expect(await withConfirm(call)).toEqual({ data: 1, error: null })
    expect(call).toHaveBeenCalledTimes(1)
    expect(useConfirmStore.getState().asking).toBeNull()
  })

  it('asks, then sends the call again once the person confirms', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: REFUSAL })
      .mockResolvedValueOnce({ data: 2, error: null })
    const result = withConfirm(call)
    await vi.waitFor(() => expect(useConfirmStore.getState().asking).toEqual(REFUSAL.ways))
    useConfirmStore.getState().answer(true)
    expect(await result).toEqual({ data: 2, error: null })
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('keeps the refusal when the person closes the dialog', async () => {
    const call = vi.fn().mockResolvedValue({ data: null, error: REFUSAL })
    const result = withConfirm(call)
    await vi.waitFor(() => expect(useConfirmStore.getState().asking).not.toBeNull())
    useConfirmStore.getState().answer(false)
    expect(await result).toEqual({ data: null, error: REFUSAL })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('never asks outside a browser', async () => {
    vi.unstubAllGlobals()
    const call = vi.fn().mockResolvedValue({ data: null, error: REFUSAL })
    expect(await withConfirm(call)).toEqual({ data: null, error: REFUSAL })
    expect(useConfirmStore.getState().asking).toBeNull()
  })

  it('answers every call that was waiting on the one dialog', async () => {
    const first = useConfirmStore.getState().ask(REFUSAL.ways)
    const second = useConfirmStore.getState().ask({ authenticator: false, passkey: true })
    expect(useConfirmStore.getState().asking).toEqual(REFUSAL.ways)
    useConfirmStore.getState().answer(true)
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(useConfirmStore.getState().asking).toBeNull()
  })
})
