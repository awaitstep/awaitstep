import type { DatabaseAdapter } from '@awaitstep/db'
import { connectionFacts } from './connection-fields.js'

/** Rows derived per statement pair, and how many of those one tick runs: a bounded tick, as the purges are. */
const BATCH = 50
const MAX_BATCHES = 20

/** Stored credentials as an object, or null when they can't be read (another encryption key). */
function readable(credentials: string): Record<string, string> | null {
  try {
    const parsed: unknown = JSON.parse(credentials)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null
  } catch {
    return null
  }
}

/**
 * Derives what is not secret about the credentials of connections stored
 * without those facts beside them (before they were kept, or by a write that
 * gave none), so the lists never decrypt to show an account. A row whose
 * credentials can't be read is left as it is (it lists as it always did: a
 * pasted token with no account named) and is read again each tick, until a
 * write of its credentials stores its facts. Once every row is derived the
 * read finds none, from an index that is then empty. Answers how many rows
 * took their facts.
 */
export async function deriveConnectionFacts(db: DatabaseAdapter): Promise<number> {
  let derived = 0
  let after: string | undefined
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const rows = await db.connectionsMissingFacts(BATCH, after)
    const facts = rows.flatMap((row) => {
      const credentials = readable(row.credentials)
      return credentials ? [{ id: row.id, facts: connectionFacts(row.provider, credentials) }] : []
    })
    if (facts.length > 0) derived += await db.storeConnectionFacts(facts)
    if (rows.length < BATCH) break
    after = rows[rows.length - 1]!.id
  }
  return derived
}
