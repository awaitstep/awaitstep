import { sql, type SQL } from 'drizzle-orm'
import type { ConnectionFacts } from '../types.js'

/* eslint-disable @typescript-eslint/no-explicit-any -- dialect-agnostic Drizzle tables */
type AnyTable = any

/**
 * The facts as a statement selects them off the connections table `c`. A row
 * from before the columns reads as a pasted token until it is derived, which
 * is how a row whose credentials can't be read has always shown.
 */
export function factFields(c: AnyTable): {
  accountSuffix: AnyTable
  authKind: SQL<ConnectionFacts['authKind']>
  canDeploy: AnyTable
} {
  return {
    accountSuffix: c.accountSuffix,
    authKind: authKindField(c),
    canDeploy: c.canDeploy,
  }
}

export function authKindField(c: AnyTable): SQL<ConnectionFacts['authKind']> {
  return sql<ConnectionFacts['authKind']>`coalesce(${c.authKind}, 'api-token')`
}

/** The columns a write of credentials sets beside them. */
export function factColumns(facts: ConnectionFacts): {
  accountSuffix: string | null
  authKind: string
  canDeploy: boolean
} {
  return {
    accountSuffix: facts.accountSuffix,
    authKind: facts.authKind,
    canDeploy: facts.canDeploy,
  }
}

/**
 * For a new row whose write gave no facts (a fixture's; every route gives
 * them): it lists as a pasted token that deploys, with no account named.
 */
export const UNKNOWN_FACTS: ConnectionFacts = {
  accountSuffix: null,
  authKind: 'api-token',
  canDeploy: true,
}
