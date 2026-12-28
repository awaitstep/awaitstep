import { useState, type SubmitEvent } from 'react'
import type { InstanceSettings } from '@awaitstep/ir/self-host'
import { useUpdateInstanceSettings } from '../data'
import type { WelcomeSetupProps } from '../../extensions/types'
import { useInstanceSession } from '../rules'
import { DomainsField, OrgCreationField, SignupsField } from './access-fields'
import { AuthLayout } from '../../components/shell/auth-layout'
import { AuthCard } from '../../components/ui/auth-card'
import { Button } from '../../components/ui/button'
import { GoTo } from '../../components/onboarding/go-to'
import { afterWelcome } from '../../components/onboarding/onboarding-steps'

const FOOTER_LINKS = [{ label: 'Docs', href: 'https://docs.awaitstep.dev' }]

type SetupValues = Pick<InstanceSettings, 'signups' | 'allowedDomains' | 'orgCreation'>

/**
 * "Set up this instance" (42b): the owner of a self-hosted install picks its
 * main rules once, after their own account's screens, then goes on to where
 * they were heading.
 */
export function InstanceSetupStep({ next }: WelcomeSetupProps) {
  const rules = useInstanceSession()?.rules
  const save = useUpdateInstanceSettings({ success: null })
  const [values, setValues] = useState<SetupValues>({
    signups: rules?.signups ?? 'open',
    allowedDomains: [],
    orgCreation: rules?.orgCreation ?? 'anyone',
  })

  function handleChange(change: Partial<SetupValues>) {
    save.reset()
    setValues((current) => ({ ...current, ...change }))
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    save.mutate({
      signups: values.signups,
      orgCreation: values.orgCreation,
      // An empty list is the default: nothing saved before is cleared by it.
      ...(values.allowedDomains.length > 0 && { allowedDomains: values.allowedDomains }),
      setupDone: true,
    })
  }

  function handleDefaults() {
    save.mutate({ setupDone: true })
  }

  // Saved: on to where they were heading, whatever a copy of the rules read
  // a moment later still says (another server process may lag by seconds).
  if (save.isSuccess) return <GoTo href={afterWelcome(next)} />

  return (
    <AuthLayout footerLinks={FOOTER_LINKS}>
      {/* Comes in like the account's steps before it. */}
      <div className="w-full max-w-[380px] animate-in fade-in-0 slide-in-from-right-3 duration-200 ease-out">
        <AuthCard
          width="sm"
          title="Set up this instance"
          lead="You own this instance. You can change these later."
        >
          <form onSubmit={handleSubmit} className="flex flex-col gap-5.5">
            <SignupsField values={values} onChange={handleChange} />
            <DomainsField
              values={values}
              onChange={handleChange}
              hint="Empty allows any address."
            />
            <OrgCreationField values={values} onChange={handleChange} />
            <div className="flex flex-col gap-2">
              <Button type="submit" loading={save.isPending}>
                Continue
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={handleDefaults}
                disabled={save.isPending}
              >
                Use the defaults
              </Button>
            </div>
          </form>
        </AuthCard>
      </div>
    </AuthLayout>
  )
}
