import type { SocketOpener, WatchSocket } from '@awaitstep/codegen'

/** A socket a test drives by hand: it records what opened it and whether it was closed. */
export class FakeSocket implements WatchSocket {
  closedWith: number | undefined
  private listeners: Record<string, ((event: { data: unknown }) => void)[]> = {}

  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    ;(this.listeners[type] ??= []).push(listener)
  }

  close(code?: number): void {
    this.closedWith = code ?? 1005
  }

  emit(type: 'message' | 'close' | 'error', data?: unknown): void {
    for (const listener of this.listeners[type] ?? []) listener({ data })
  }

  event(eventId: number, type: string): void {
    this.emit('message', JSON.stringify({ instanceId: 'i-1', eventId, type, timestamp: 't' }))
  }
}

export interface Opened {
  url: string
  headers: Record<string, string>
  signal: AbortSignal
}

/** An opener that hands out `socket` and records the call. */
export function openerFor(socket: FakeSocket): { opener: SocketOpener; calls: Opened[] } {
  const calls: Opened[] = []
  return {
    calls,
    opener: (url, init) => {
      calls.push({ url, ...init })
      return Promise.resolve(socket)
    },
  }
}
