import { accountExtensionPath } from '../../lib/dashboard-paths'
import { INSTANCE_EXTENSION_ID } from '../extension-id'

/** Instance settings' tabs. */
export type InstancePage =
  'general' | 'features' | 'platform' | 'notifications' | 'assistant' | 'owners'

/** Instance settings: General at `/ext/instance`, the other tabs under it. */
export function instancePath(page: InstancePage = 'general'): string {
  return accountExtensionPath(INSTANCE_EXTENSION_ID, page === 'general' ? '' : page)
}
import { LinkTabs } from '../../components/ui/link-tabs'
import { PageIntro } from '../../components/shell/page-intro'

interface InstanceHeaderProps {
  page: InstancePage
  /** How many owners there are, once the tab's own data says. */
  owners?: number
}

/** "Instance settings" and its General · Features · Platform settings · Notifications · Owners tabs, on every tab. */
export function InstanceHeader({ page, owners }: InstanceHeaderProps) {
  return (
    <>
      <PageIntro
        title="Instance settings"
        description="How this instance works for everyone on it. Only instance owners see this page."
      />
      <LinkTabs
        label="Instance settings sections"
        activeKey={page}
        tabs={[
          { key: 'general', label: 'General', href: instancePath('general') },
          { key: 'features', label: 'Features', href: instancePath('features') },
          {
            key: 'platform',
            label: 'Platform settings',
            href: instancePath('platform'),
          },
          { key: 'notifications', label: 'Notifications', href: instancePath('notifications') },
          { key: 'assistant', label: 'Assistant', href: instancePath('assistant') },
          { key: 'owners', label: 'Owners', href: instancePath('owners'), count: owners },
        ]}
      />
    </>
  )
}
