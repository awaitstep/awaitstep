import { useState } from 'react'
import { X } from 'lucide-react'
import { Banner } from '../../components/ui/banner'
import { Button } from '../../components/ui/button'
import { ShellLink } from '../../components/ui/shell-link'
import { browserStorage } from '../../stores/ssr-safe-storage'
import { useChannelNotice } from '../data'
import { useInstanceSession } from '../rules'
import { instancePath } from './instance-header'

const DISMISSED_KEY = 'awaitstep:instance:channel-notice-dismissed'

/** On an organization's home, for instance owners: nobody hears of failures outside the Inbox yet. */
export function ChannelNotice() {
  const owner = useInstanceSession()?.owner === true
  const [dismissed, setDismissed] = useState(() => browserStorage().getItem(DISMISSED_KEY) !== null)
  const { data } = useChannelNotice({ enabled: owner && !dismissed })

  function handleDismiss() {
    browserStorage().setItem(DISMISSED_KEY, '1')
    setDismissed(true)
  }

  if (dismissed || data?.show !== true) return null
  return (
    <Banner
      tone="info"
      action={
        <span className="flex items-center gap-2">
          <ShellLink
            href={instancePath('notifications')}
            className="font-medium underline underline-offset-4"
          >
            Add a channel
          </ShellLink>
          <Button
            type="button"
            variant="ghost"
            className="size-7 p-0"
            aria-label="Dismiss"
            onClick={handleDismiss}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </span>
      }
    >
      Organizations without their own channel only see failures in the Inbox.
    </Banner>
  )
}
