import type { WatchSocket } from '@awaitstep/codegen'

/** A socket a test drives by hand; it records whether it was closed. */
export class FakeSocket implements WatchSocket {
  closedWith: number | undefined
  private listeners: Record<string, ((event: { data: unknown }) => void)[]> = {}

  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    ;(this.listeners[type] ??= []).push(listener)
  }

  removeEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== listener)
  }

  close(code?: number): void {
    this.closedWith = code ?? 1005
  }

  emit(type: 'open' | 'message' | 'close' | 'error', data?: unknown): void {
    for (const listener of [...(this.listeners[type] ?? [])]) listener({ data })
  }

  event(eventId: number, type: string): void {
    this.emit('message', JSON.stringify({ instanceId: 'inst-1', eventId, type }))
  }
}
