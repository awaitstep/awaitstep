import type { ReactNode } from 'react'
import Logo from '../icons/logo'
import { ShellLink } from '../ui/shell-link'

export interface FooterLink {
  label: string
  href: string
}

interface AuthLayoutProps {
  /** Docs, Status, Privacy. Leave out for no footer. */
  footerLinks?: FooterLink[]
  /** The logo and name at the header's left. On by default. */
  brand?: boolean
  /**
   * On wide screens, gives half the page to a quiet dotted panel (the
   * marketing site's page-head pattern): for sign-in.
   */
  scene?: boolean
  /** At the header's right, e.g. who is signed in and a way to switch. */
  account?: ReactNode
  /** One `AuthCard`. */
  children: ReactNode
}

/**
 * The dotted half, fading out towards the edges; the dots drift and glint
 * (`scene-dots` and `scene-glints` in styles.css) in the theme's own colours.
 */
function ScenePanel() {
  return (
    <div
      aria-hidden="true"
      className="relative hidden overflow-hidden border-l border-border bg-background lg:block"
    >
      <div className="absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,black_45%,transparent_100%)]">
        <div className="scene-dots absolute inset-0" />
        <div className="scene-glints absolute inset-0" />
      </div>
    </div>
  )
}

/** The frame for screens before the dashboard: sign-in, invites, choosing an org. */
export function AuthLayout({
  footerLinks = [],
  brand = true,
  scene,
  account,
  children,
}: AuthLayoutProps) {
  const column = (
    <div className="flex min-h-svh flex-col">
      {(brand || account) && (
        <header className="flex items-center gap-2.5 px-7 py-5 text-sm font-semibold">
          {brand && (
            <>
              <Logo className="h-5 w-auto" />
              AwaitStep
            </>
          )}
          {account && <div className="ml-auto text-xs font-normal">{account}</div>}
        </header>
      )}
      <main className="flex flex-1 items-center justify-center px-4 pb-16 pt-6">{children}</main>
      {footerLinks.length > 0 && (
        <footer className="flex flex-wrap justify-center gap-4.5 p-4.5 text-2xs text-muted-foreground">
          {footerLinks.map((link) => (
            <ShellLink key={link.href} href={link.href} className="hover:text-foreground">
              {link.label}
            </ShellLink>
          ))}
        </footer>
      )}
    </div>
  )
  if (!scene) return <div className="bg-background text-foreground">{column}</div>
  return (
    <div className="grid min-h-svh bg-background text-foreground lg:grid-cols-2">
      {column}
      <ScenePanel />
    </div>
  )
}
