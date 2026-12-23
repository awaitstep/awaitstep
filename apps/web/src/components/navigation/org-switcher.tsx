import { useState, type ReactElement } from 'react'
import { useMayCreateOrg } from '../../extensions/sessions'
import { Plus, Settings } from 'lucide-react'
import { useSwitcherOrgs } from '../../data/dashboard/pickers'
import { orgSettingsPath } from '../../lib/dashboard-paths'
import { ScopeSwitcher, type ScopeAction } from '../shell/scope-switcher'
import { useGoTo } from './router-shell-link'
import { orgDetail } from './switcher-details'
import { useOrgActions } from './use-org-actions'

interface OrgSwitcherProps {
  /** The phone header's org button. */
  trigger: ReactElement
  current: { slug: string; name: string }
}

/** Switches organization; also New organization and the current org's settings. */
export function OrgSwitcher({ trigger, current }: OrgSwitcherProps) {
  const [open, setOpen] = useState(false)
  // Asked for when the switcher opens: the frame shows its trigger on every page.
  const orgs = useSwitcherOrgs({ enabled: open })
  const { openOrg, newOrg } = useOrgActions(current.slug)
  const goTo = useGoTo()
  const canCreate = useMayCreateOrg()

  const actions: ScopeAction[] = [
    ...(canCreate
      ? [{ id: 'new', label: 'New organization', icon: Plus, tone: 'primary' } as const]
      : []),
    { id: 'settings', label: `${current.name} settings`, icon: Settings },
  ]

  function handleAction(id: string) {
    if (id === 'new') newOrg()
    else goTo(orgSettingsPath(current.slug))
  }

  return (
    <ScopeSwitcher
      trigger={trigger}
      label="Switch organization"
      side="bottom"
      groups={[
        {
          label: 'Organizations',
          items: (orgs.data ?? []).map((org) => ({
            id: org.slug,
            name: org.name,
            detail: orgDetail(org),
            tile: { initial: org.initial },
          })),
        },
      ]}
      currentId={current.slug}
      currentLabel="Current organization"
      onSelect={openOrg}
      actions={actions}
      onAction={handleAction}
      open={open}
      onOpenChange={setOpen}
    />
  )
}
