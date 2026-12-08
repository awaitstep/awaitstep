import { Banner } from '../../components/ui/banner'
import { useInstanceOwnerMissing } from '../data'

/**
 * Above the dashboard while `INSTANCE_OWNER_EMAIL` names no account that has
 * become owner yet. It names the setting, never the configured address.
 */
export function OwnerMissingNotice() {
  const { data } = useInstanceOwnerMissing()
  if (data?.ownerMissing !== true) return null
  return (
    <Banner tone="warn">
      This install has no owner yet. The account named in INSTANCE_OWNER_EMAIL becomes owner when it
      signs in with a verified address.
    </Banner>
  )
}
