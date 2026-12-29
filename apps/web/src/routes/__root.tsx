import { createRootRoute, Outlet, Scripts, Link, useMatches } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useAssistantDockStore } from '../stores/assistant-dock-store'
import { useThemeStore } from '../stores/theme-store'
import { PageHead } from '../components/page-head'
import { ThemeScript } from '../components/theme-script'
import { QueryProvider } from '../lib/query-provider'
import { showCarriedToast } from '../lib/action-toast'
import { Toaster } from '../components/ui/toaster'
import { isCanvasRoute } from '../lib/shell-routes'
import { ZOD_JITLESS_SCRIPT } from '../lib/zod-jitless'
import satoshiWoff2 from '@awaitstep/theme/fonts/Satoshi-Variable.woff2?url'
import { SHARE_CARD_META } from '../lib/share-card'
import '../styles.css'

export const Route = createRootRoute({
  notFoundComponent: NotFound,
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      ...SHARE_CARD_META,
    ],
    title: 'AwaitStep',
    links: [
      // The body face: start the download with the document, not after the CSS.
      {
        rel: 'preload',
        href: satoshiWoff2,
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous',
      },
      {
        rel: 'icon',
        href: '/favicon.ico',
      },
    ],
    // Before the app's modules: no Zod schema may probe for `eval`.
    scripts: [{ children: ZOD_JITLESS_SCRIPT }],
  }),
  component: RootComponent,
})

function ClientToaster() {
  const [mounted, setMounted] = useState(false)
  const theme = useThemeStore((s) => s.theme)
  const matches = useMatches()
  const onCanvas = isCanvasRoute(matches)
  const dockOpen = useAssistantDockStore((s) => s.open)
  const chatOpen = dockOpen || matches.some((m) => 'chat' in m.search && m.search.chat)
  useEffect(() => setMounted(true), [])
  // After the Toaster has mounted: a toast an action left for this page (signing out reloads).
  useEffect(() => {
    if (mounted) showCarriedToast()
  }, [mounted])
  if (!mounted) return null
  return (
    <Toaster
      theme={theme === 'light' ? 'light' : 'dark'}
      position={onCanvas || chatOpen ? 'top-center' : 'bottom-right'}
    />
  )
}

function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-4">
      <h1 className="text-6xl font-bold tracking-tight">404</h1>
      <p className="text-muted-foreground">This page couldn’t be found.</p>
      <Link to="/" className="mt-3 text-sm text-primary-ink  -offset-4">
        Go home
      </Link>
    </div>
  )
}

function RootComponent() {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <PageHead />
      </head>
      <body className="min-h-screen" suppressHydrationWarning>
        <ThemeScript />
        <QueryProvider>
          <Outlet />
          <ClientToaster />
        </QueryProvider>
        <Scripts />
      </body>
    </html>
  )
}
