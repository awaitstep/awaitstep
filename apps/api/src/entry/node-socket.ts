import type { SocketOpener } from '@awaitstep/codegen'

// The DOM's type for the constructor has no place for headers; Node's client takes them.
type NodeWebSocketConstructor = new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket

/**
 * Opens a WebSocket with Node's own client, which takes request headers in
 * its options (a browser's does not).
 */
export const openNodeSocket: SocketOpener = (url, { headers, signal }) =>
  new Promise((resolve, reject) => {
    const NodeWebSocket = WebSocket as unknown as NodeWebSocketConstructor
    if (signal.aborted) {
      reject(new Error('The socket was not opened: aborted'))
      return
    }
    let socket: WebSocket
    try {
      socket = new NodeWebSocket(url, { headers })
    } catch {
      // Not the runtime's words: they quote a header it will not send, and that is the token.
      reject(new Error('The socket could not be opened'))
      return
    }
    const settle = () => {
      socket.removeEventListener('open', onOpen)
      socket.removeEventListener('error', onRefused)
      socket.removeEventListener('close', onRefused)
      signal.removeEventListener('abort', onAbort)
    }
    const onOpen = () => {
      settle()
      resolve(socket)
    }
    const onRefused = () => {
      settle()
      reject(new Error('The socket was refused'))
    }
    const onAbort = () => {
      settle()
      socket.close()
      reject(new Error('The socket was not opened: aborted'))
    }
    socket.addEventListener('open', onOpen)
    socket.addEventListener('error', onRefused)
    socket.addEventListener('close', onRefused)
    signal.addEventListener('abort', onAbort)
  })
