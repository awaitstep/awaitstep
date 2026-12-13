import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, request } from '../api-client'
import { useConfirmStore } from '../../stores/confirm-store'

const REFUSAL = {
  error: 'Confirm it’s you first',
  code: 'CONFIRM_REQUIRED',
  ways: { authenticator: true, passkey: false },
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  useConfirmStore.setState({ asking: null, waiters: [] })
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('window', {})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a request refused until the person confirms', () => {
  it('is sent again, with the same body, once they confirm', async () => {
    fetchMock.mockResolvedValueOnce(json(REFUSAL, 403)).mockResolvedValueOnce(json({ id: 'k1' }))
    const result = request('/api-keys', { method: 'POST', body: '{"name":"qa"}' })
    await vi.waitFor(() => expect(useConfirmStore.getState().asking).toEqual(REFUSAL.ways))
    useConfirmStore.getState().answer(true)

    expect(await result).toEqual({ id: 'k1' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: '{"name":"qa"}' })
  })

  it('fails with the refusal when they close the dialog, and is not sent again', async () => {
    fetchMock.mockResolvedValue(json(REFUSAL, 403))
    const result = request('/api-keys', { method: 'POST' })
    await vi.waitFor(() => expect(useConfirmStore.getState().asking).not.toBeNull())
    useConfirmStore.getState().answer(false)

    await expect(result).rejects.toMatchObject({ message: 'Confirm it’s you first', status: 403 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('asks once: a second refusal is the answer', async () => {
    fetchMock.mockResolvedValue(json(REFUSAL, 403))
    const result = request('/api-keys', { method: 'POST' })
    await vi.waitFor(() => expect(useConfirmStore.getState().asking).not.toBeNull())
    useConfirmStore.getState().answer(true)

    await expect(result).rejects.toBeInstanceOf(ApiError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(useConfirmStore.getState().asking).toBeNull()
  })

  it('does not ask about any other 403', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Only owners can do that' }, 403))
    await expect(request('/api-keys', { method: 'POST' })).rejects.toMatchObject({
      message: 'Only owners can do that',
    })
    expect(useConfirmStore.getState().asking).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
