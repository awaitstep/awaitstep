import { useEffect } from 'react'
import { leaveFirstRun } from './leave-first-run'

/** Leaves the first-run screens for an app path as soon as it renders. */
export function GoTo({ href }: { href: string }) {
  useEffect(() => leaveFirstRun(href), [href])
  return null
}
