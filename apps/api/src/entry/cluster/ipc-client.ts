import { decodeError, type CallTarget, type IpcPort } from './protocol.js'

/**
 * A call that gets no reply in this long fails. Main replies to every call it
 * relays even when the background worker dies, so this only catches a hang:
 * longer than any test-session start (install, then up to a minute to come up).
 */
export const CALL_TIMEOUT_MS = 10 * 60_000

export interface IpcClient {
  call<T>(target: CallTarget, method: string, args: unknown[]): Promise<T>
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** Calls over `port`, each answered by the reply carrying its id. */
export function createIpcClient(port: IpcPort, options: { timeoutMs?: number } = {}): IpcClient {
  const timeoutMs = options.timeoutMs ?? CALL_TIMEOUT_MS
  const pending = new Map<number, Pending>()
  let nextId = 1

  port.onMessage((message) => {
    if (message.type !== 'reply') return
    const waiting = pending.get(message.id)
    if (!waiting) return
    pending.delete(message.id)
    clearTimeout(waiting.timer)
    if (message.ok) waiting.resolve(message.value)
    else waiting.reject(decodeError(message.error))
  })

  return {
    call<T>(target: CallTarget, method: string, args: unknown[]): Promise<T> {
      const id = nextId++
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`No answer to ${method} in ${Math.round(timeoutMs / 1000)}s`))
        }, timeoutMs)
        timer.unref?.()
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
        try {
          if (port.send({ type: 'call', id, target, method, args }) === false) {
            throw new Error('The channel to the main process is closed')
          }
        } catch (err) {
          pending.delete(id)
          clearTimeout(timer)
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
    },
  }
}
