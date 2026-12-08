import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { useEditorAccess } from '../../contexts/editor-scope-context'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { useLockDeployed } from './use-lock-deployed'

interface LockedLiveBannerProps {
  workflowId: string
  /** The locked live version; null once it is deleted, which leaves nothing to unlock. */
  versionId: string | null
  /** Why the action is refused, naming the version and its account. */
  children: ReactNode
}

/**
 * A locked live version refusing Take down or Delete, with the Unlock that
 * lifts it: whatever account it runs on, not only the newest the ⋯ menu locks.
 */
export function LockedLiveBanner({ workflowId, versionId, children }: LockedLiveBannerProps) {
  const lock = useLockDeployed(workflowId, versionId ?? undefined)
  const { canEdit } = useEditorAccess()

  function handleUnlock() {
    lock.mutate(false)
  }

  const unlock =
    canEdit && versionId ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleUnlock}
        loading={lock.isPending}
      >
        Unlock
      </Button>
    ) : null

  return (
    <Banner tone="warn" icon={Lock} action={unlock}>
      {children}
    </Banner>
  )
}
