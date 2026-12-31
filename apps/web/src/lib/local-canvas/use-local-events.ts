import { useEffect, useState } from 'react'
import { localEventsUrl } from './api'

/**
 * Listens for file changes from the program serving the page. `onChange` runs
 * for each one with the paths that changed (from the folder the workflows are
 * kept in), and with none when the connection comes back, since changes made
 * meanwhile were not heard. Returns whether the program is still there.
 */
export function useLocalEvents(onChange: (files: string[]) => void): boolean {
  const [connected, setConnected] = useState(true)
  // A subscription to a stream that lives outside React: opened once, closed on leaving.
  useEffect(() => {
    const events = new EventSource(localEventsUrl())
    events.onopen = () => {
      setConnected(true)
      onChange([])
    }
    events.onmessage = (event: MessageEvent<string>) => {
      try {
        const { files } = JSON.parse(event.data) as { files?: unknown }
        onChange(Array.isArray(files) ? files.filter((file) => typeof file === 'string') : [])
      } catch {
        onChange([])
      }
    }
    // The browser tries again by itself; until it succeeds the program counts as stopped.
    events.onerror = () => setConnected(false)
    return () => events.close()
  }, [onChange])
  return connected
}
