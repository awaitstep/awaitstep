import { instancePath, type InstancePage } from '../../lib/dashboard-paths'
import { LinkTabs } from '../ui/link-tabs'
import { PageIntro } from '../shell/page-intro'

interface InstanceHeaderProps {
  page: InstancePage
  /** How many owners there are, once the tab's own data says. */
  owners?: number
}

/** "Instance settings" and its General · Features · Owners tabs, on every tab. */
export function InstanceHeader({ page, owners }: InstanceHeaderProps) {
  return (
    <>
      <PageIntro
        title="Instance settings"
        description="How this install works for everyone on it. Only instance owners see this page."
      />
      <LinkTabs
        label="Instance settings sections"
        activeKey={page}
        tabs={[
          { key: 'general', label: 'General', href: instancePath('general') },
          { key: 'features', label: 'Features', href: instancePath('features') },
          { key: 'owners', label: 'Owners', href: instancePath('owners'), count: owners },
        ]}
      />
    </>
  )
}
