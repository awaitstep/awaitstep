import { useEffect, useRef, type RefObject } from 'react'

/** False once the component is gone: what it waited for must not move the person any more. */
export function useOnPage(): RefObject<boolean> {
  const onPage = useRef(true)
  useEffect(() => {
    onPage.current = true
    return () => {
      onPage.current = false
    }
  }, [])
  return onPage
}
