import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { AuthLayout } from '../shell/auth-layout'

const FOOTER_LINKS = [{ label: 'Docs', href: 'https://docs.awaitstep.dev' }]

interface OnboardingFrameProps {
  /** The screen's `AuthCard` width: `sm` for a form, `md` for a list. */
  width: 'sm' | 'md'
  /** Which screen this is: a change slides the new one in. */
  screen: string
  /** The person went back: the screen comes in from the other side. */
  back?: boolean
  /** One `AuthCard`. */
  children: ReactNode
}

/** The first-run screens' frame: logo header, then the screen. */
export function OnboardingFrame({ width, screen, back, children }: OnboardingFrameProps) {
  return (
    <AuthLayout footerLinks={FOOTER_LINKS}>
      <div
        key={screen}
        className={cn(
          'w-full animate-in fade-in-0 duration-200 ease-out',
          width === 'sm' ? 'max-w-[380px]' : 'max-w-[460px]',
          back ? 'slide-in-from-left-3' : 'slide-in-from-right-3',
        )}
      >
        {children}
      </div>
    </AuthLayout>
  )
}
