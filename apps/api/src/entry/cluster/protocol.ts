import { GenerateInputError, TestSessionRefusal, type DiagnosticSource } from '@awaitstep/codegen'

/**
 * Messages between the self-host entry's processes. Request workers and the
 * background worker never talk directly: every call goes through the main
 * process, over the IPC channel Node opens for each forked worker. Nothing
 * else on the host can reach that channel, which a loopback port or a socket
 * file would not promise: workflow code in test sessions runs here too.
 */

/** Who answers a call: the background worker, or the main process itself. */
export type CallTarget = 'background' | 'main'

export interface CallMessage {
  type: 'call'
  id: number
  target: CallTarget
  method: string
  args: unknown[]
}

export interface EncodedError {
  name: string
  message: string
  status?: number
  retryAfterSeconds?: number
  /** Set for a `GenerateInputError` (or a subclass): the workflow's to fix, answered 422. */
  generateInput?: { source: DiagnosticSource; path?: string; nodeId?: string }
}

export type ReplyMessage =
  | { type: 'reply'; id: number; ok: true; value: unknown }
  | { type: 'reply'; id: number; ok: false; error: EncodedError }

/** The background worker's process groups, so main can stop them if it dies. */
export interface TrackMessage {
  type: 'track' | 'untrack'
  pid: number
}

/** A worker finished starting. */
export interface ReadyMessage {
  type: 'ready'
}

export type ClusterMessage = CallMessage | ReplyMessage | TrackMessage | ReadyMessage

/** Either end of an IPC channel: a worker's `process`, or main's handle on one worker. */
export interface IpcPort {
  /** `false` when the channel is closed and nothing was sent. */
  send(message: ClusterMessage): boolean | void
  onMessage(listener: (message: ClusterMessage) => void): void
}

export function isClusterMessage(value: unknown): value is ClusterMessage {
  if (typeof value !== 'object' || value === null) return false
  const type = (value as { type?: unknown }).type
  return (
    type === 'call' ||
    type === 'reply' ||
    type === 'track' ||
    type === 'untrack' ||
    type === 'ready'
  )
}

/** An error as it crosses: what callers read off it (`status`, `retryAfterSeconds`) and its message. */
export function encodeError(err: unknown): EncodedError {
  if (err instanceof TestSessionRefusal) {
    return {
      name: err.name,
      message: err.message,
      status: err.status,
      ...(err.retryAfterSeconds !== undefined && { retryAfterSeconds: err.retryAfterSeconds }),
    }
  }
  if (err instanceof GenerateInputError) {
    return {
      name: err.name,
      message: err.message,
      generateInput: {
        source: err.source,
        ...(err.path !== undefined && { path: err.path }),
        ...(err.nodeId !== undefined && { nodeId: err.nodeId }),
      },
    }
  }
  if (err instanceof Error) return { name: err.name, message: err.message }
  return { name: 'Error', message: String(err) }
}

/**
 * The error back as its own class where a caller tells classes apart
 * (`instanceof TestSessionRefusal`, `instanceof GenerateInputError`). A
 * subclass comes back as its base class, under its own name.
 */
export function decodeError(encoded: EncodedError): Error {
  if (encoded.name === 'TestSessionRefusal' && typeof encoded.status === 'number') {
    return new TestSessionRefusal(encoded.message, encoded.status, {
      ...(encoded.retryAfterSeconds !== undefined && {
        retryAfterSeconds: encoded.retryAfterSeconds,
      }),
    })
  }
  if (encoded.generateInput) {
    const { source, path, nodeId } = encoded.generateInput
    const error = new GenerateInputError(encoded.message, source, {
      ...(path !== undefined && { path }),
      ...(nodeId !== undefined && { nodeId }),
    })
    error.name = encoded.name
    return error
  }
  const error = new Error(encoded.message)
  error.name = encoded.name
  return error
}

/** What a call gets while the background worker is down or restarting: a refusal worth retrying. */
export function backgroundUnavailable(): EncodedError {
  return encodeError(
    new TestSessionRefusal(
      'Test sessions and local dev are restarting. Try again in a few seconds.',
      503,
      { retryAfterSeconds: 5 },
    ),
  )
}
