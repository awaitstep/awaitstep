import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '../../lib/utils'
import { AuthLayout } from '../shell/auth-layout'
import { ONBOARDING_STEPS, type OnboardingStepId } from './onboarding-steps'

const FOOTER_LINKS = [{ label: 'Docs', href: 'https://docs.awaitstep.dev' }]

function OnboardingStepper({ current }: { current: OnboardingStepId }) {
  const at = ONBOARDING_STEPS.findIndex((step) => step.id === current)
  return (
    <ol aria-label="Setup steps" className="flex items-center gap-2.5">
      {ONBOARDING_STEPS.map((step, index) => (
        <li
          key={step.id}
          aria-current={index === at ? 'step' : undefined}
          className="flex items-center gap-2.5"
        >
          {index > 0 && <span aria-hidden="true" className="h-px w-4.5 bg-border" />}
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                'flex size-4.5 items-center justify-center rounded-full text-3xs font-semibold',
                index < at && 'bg-primary text-primary-foreground',
                index === at && 'border-[1.5px] border-primary-ink text-primary-ink',
                index > at && 'bg-muted text-muted-foreground',
              )}
            >
              {index < at ? <Check className="size-2.5" strokeWidth={3.4} /> : index + 1}
            </span>
            <span
              className={cn('text-xs', index === at ? 'text-foreground' : 'text-muted-foreground')}
            >
              {step.label}
              {index < at && <span className="sr-only"> (done)</span>}
            </span>
          </span>
        </li>
      ))}
    </ol>
  )
}

interface OnboardingFrameProps {
  current: OnboardingStepId
  /** The step's `AuthCard` width: `sm` for a form, `md` for a list. */
  width: 'sm' | 'md'
  /**
   * Which screen of the step this is, when a step has several: a change
   * slides the new one in.
   */
  screen?: string
  /** The person went back: the screen comes in from the other side. */
  back?: boolean
  /** One `AuthCard`. */
  children: ReactNode
}

/** The first-run screens' frame (40a–41a): logo header, the stepper, then the step. */
export function OnboardingFrame({ current, width, screen, back, children }: OnboardingFrameProps) {
  return (
    <AuthLayout footerLinks={FOOTER_LINKS}>
      <div
        className={cn(
          'flex w-full flex-col gap-5.5',
          width === 'sm' ? 'max-w-[380px]' : 'max-w-[460px]',
        )}
      >
        <OnboardingStepper current={current} />
        <div
          key={screen ?? current}
          className={cn(
            'animate-in fade-in-0 duration-200 ease-out',
            back ? 'slide-in-from-left-3' : 'slide-in-from-right-3',
          )}
        >
          {children}
        </div>
      </div>
    </AuthLayout>
  )
}
