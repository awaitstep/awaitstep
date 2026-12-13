import { useMemo } from 'react'
import type { OssFeature } from '@awaitstep/ir'
import { useDisabledFeatures } from '../../lib/feature-switches'

/** The ways in to connecting a Cloudflare account that this instance leaves on. */
export interface AccountConnecting {
  /** Connecting a new account or reconnecting one, by OAuth or a pasted token. */
  connect: boolean
  /** Pasting an API token: the connect form and Replace token. */
  pasteTokens: boolean
}

/** `connections.ownAccounts` off closes every way in, pasted tokens included. */
export function accountConnecting(disabled: readonly OssFeature[]): AccountConnecting {
  const connect = !disabled.includes('connections.ownAccounts')
  return { connect, pasteTokens: connect && !disabled.includes('connections.apiTokens') }
}

/** `accountConnecting` for the instance's feature switches. */
export function useAccountConnecting(): AccountConnecting {
  const disabled = useDisabledFeatures()
  return useMemo(() => accountConnecting(disabled), [disabled])
}
