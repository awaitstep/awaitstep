import type { AnyRouteMatch } from '@tanstack/react-router'
import { useParams } from '@tanstack/react-router'
import installed from 'virtual:awaitstep/extensions'
import { pageHead, type DashboardPage } from '../components/navigation/dashboard-page'
import { PageNotFound } from '../components/navigation/dashboard-shell'
import { framedAccountPage, resolveAccountPage } from './account-pages'
import { enabledExtensions, useEnabledExtensions } from './registry'

/** `head` for `/ext/{id}/{path}`: it runs before the layout fills the store, so it reads the features from the `_authed` match. */
export function accountExtensionPageHead(
  splat: string | undefined,
  matches: readonly AnyRouteMatch[],
) {
  const loaderData = matches.find((match) => match.routeId === '/_authed')?.loaderData as
    { features?: readonly string[] } | undefined
  const resolved = resolveAccountPage(
    enabledExtensions(installed, loaderData?.features ?? []),
    splat,
  )
  return pageHead({ kind: 'account-extension', page: framedAccountPage(resolved) })
}

/** The org-less frame's page, with an extension's account page named from its URL. */
export function useFramedAccountPage(declared: DashboardPage | null): DashboardPage | null {
  const { _splat: splat } = useParams({ strict: false }) as { _splat?: string }
  const extensions = useEnabledExtensions()
  if (declared?.kind !== 'account-extension') return declared
  return { ...declared, page: framedAccountPage(resolveAccountPage(extensions, splat)) }
}

/** `/ext/{id}/{path}`: an extension's page of your account; it draws its own body. */
export function AccountExtensionPage({ splat }: { splat: string | undefined }) {
  const resolved = resolveAccountPage(useEnabledExtensions(), splat)
  if (!resolved) return <PageNotFound />
  const Page = resolved.page.component
  return <Page />
}
