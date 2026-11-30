import type { SocketOpener } from '@awaitstep/codegen'

/** Opens a WebSocket from a Worker: a fetch that asks for the upgrade. */
export const openWorkerSocket: SocketOpener = async (url, { headers, signal }) => {
  let response: Response
  try {
    response = await fetch(url.replace(/^ws/, 'http'), {
      headers: { ...headers, Upgrade: 'websocket' },
      signal,
    })
  } catch {
    // Not the runtime's words: they may quote the request, and its headers hold a token.
    throw new Error('The socket could not be opened')
  }
  const socket = response.webSocket
  if (!socket) {
    await response.body?.cancel()
    throw new Error(`The socket was refused (${response.status})`)
  }
  socket.accept()
  return socket
}
