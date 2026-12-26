import { useRef } from 'react'
import { MoreHorizontal } from 'lucide-react'
import type { ApiKey } from '../../../types/dashboard/api-keys'
import { Button } from '../../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { isExpired } from './key-format'

/** What someone set out to change about a key that stays. */
export interface KeyChange {
  key: ApiKey
  kind: 'edit' | 'regenerate'
  /** The row's menu button, which stays whatever the change makes of the key. */
  opener?: HTMLElement | null
}

interface KeyRowActionsProps {
  apiKey: ApiKey
  onChange: (change: KeyChange) => void
  onRevoke: (key: ApiKey) => void
  now: Date
}

/**
 * The actions on a key managed where it is listed: Edit, or Regenerate once it
 * expired, and the rest behind the menu. An agent app has no secret and got its
 * access by consent, so it can only be revoked.
 */
export function KeyRowActions({ apiKey, onChange, onRevoke, now }: KeyRowActionsProps) {
  const menuRef = useRef<HTMLButtonElement>(null)
  const hasSecret = apiKey.source === 'key'
  const expired = isExpired(apiKey.expiresAt, now)

  function handleEdit() {
    onChange({ key: apiKey, kind: 'edit', opener: menuRef.current })
  }

  function handleRegenerate() {
    onChange({ key: apiKey, kind: 'regenerate', opener: menuRef.current })
  }

  function handleRevoke() {
    onRevoke(apiKey)
  }

  return (
    <span className="flex items-center justify-end gap-1">
      {hasSecret && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`${expired ? 'Regenerate' : 'Edit'} ${apiKey.name}`}
          onClick={expired ? handleRegenerate : handleEdit}
        >
          {expired ? 'Regenerate' : 'Edit'}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={menuRef}
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`More actions for ${apiKey.name}`}
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {hasSecret && !expired && (
            <DropdownMenuItem onSelect={handleRegenerate}>Regenerate key</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={handleRevoke} className="text-status-error">
            Revoke key
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
