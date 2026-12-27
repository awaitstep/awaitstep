import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequestUrl } from '@tanstack/react-start/server'

/** The address of the page being loaded, as the browser has it. */
const currentUrl = createIsomorphicFn()
  .server((): URL => getRequestUrl())
  .client((): URL => new URL(window.location.href))

/**
 * The path a page load asked for, to come back to. The router's own `href`
 * writes the query anew from its parsed values (repeated params become one),
 * which breaks a signed query, so the address is taken as it was sent. Not
 * when the router is loading another page than the one in the address bar.
 */
export function askedPath(location: { pathname: string; href: string }): string {
  const url = currentUrl()
  if (url.pathname !== location.pathname) return location.href
  return `${url.pathname}${url.search}${url.hash}`
}
