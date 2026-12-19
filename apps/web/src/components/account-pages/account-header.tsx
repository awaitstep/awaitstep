import { accountPath, type AccountPage } from '../../lib/dashboard-paths'
import { useFeatureOn } from '../../lib/feature-switches'
import { LinkTabs } from '../ui/link-tabs'
import { PageIntro } from '../shell/page-intro'

interface AccountHeaderProps {
  page: AccountPage
}

/** "Your account" and its tabs, on each account page; Connected apps only where agent apps may sign in. */
export function AccountHeader({ page }: AccountHeaderProps) {
  const agents = useFeatureOn('agents')
  return (
    <>
      <PageIntro title="Your account" description="Applies to you across all organizations." />
      <LinkTabs
        label="Account sections"
        activeKey={page}
        tabs={[
          { key: 'profile', label: 'Profile', href: accountPath('profile') },
          { key: 'sessions', label: 'Sessions and sign-in', href: accountPath('sessions') },
          ...(agents ? [{ key: 'apps', label: 'Connected apps', href: accountPath('apps') }] : []),
        ]}
      />
    </>
  )
}
