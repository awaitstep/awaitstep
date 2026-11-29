import { Navigate } from '@tanstack/react-router'
import { routerTarget } from '../navigation/router-shell-link'

/** Leaves for an app path as soon as it renders, replacing this history entry. */
export function GoTo({ href }: { href: string }) {
  const target = routerTarget(href)
  if (target.kind === 'anchor') return <Navigate to="/dashboard" replace />
  return <Navigate to={target.to} search={target.search} hash={target.hash} replace />
}
