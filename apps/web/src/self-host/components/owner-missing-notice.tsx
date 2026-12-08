import { Banner } from '../../components/ui/banner'
import { useInstanceSession } from '../rules'

/**
 * Above the dashboard while `INSTANCE_OWNER_EMAIL` names no account that has
 * become owner yet: the signed-in person is told the install has no owner,
 * without showing the configured address.
 */
export function OwnerMissingNotice() {
  const noOwnerYet = useInstanceSession()?.rules.noOwnerYet === true
  if (!noOwnerYet) return null
  return (
    <Banner tone="warn">
      This install has no owner yet — INSTANCE_OWNER_EMAIL doesn't match your account.
    </Banner>
  )
}
