import { nanoid } from 'nanoid'
import { HTTPException } from 'hono/http-exception'
import type { AssistantProposedChange } from '@awaitstep/ir'
import type { AssistantProposalRow, AssistantProposalStore } from '@awaitstep/db'
import { withoutUnseen } from '../../lib/unseen.js'
import { byId, NO_DELTA, type Delta } from './delta.js'
import type { Unit } from './units.js'

/** D1 stores no larger row than 2 MB. */
const CONTENT_MAX = 1_500_000

/** A change as it is stored; `at` is when the person decided on it. */
export type StoredChange = AssistantProposedChange & { at?: string }

export function deltaOf(row: AssistantProposalRow | null): Delta {
  if (!row) return NO_DELTA
  const stored = JSON.parse(row.content) as Delta
  return {
    ...stored,
    nodes: byId(Object.entries(stored.nodes)),
    edges: byId(Object.entries(stored.edges)),
    moves: byId(Object.entries(stored.moves)),
    files: byId(Object.entries(stored.files)),
  }
}

export function changesOf(row: Pick<AssistantProposalRow, 'changes'> | null): StoredChange[] {
  return row ? (JSON.parse(row.changes) as StoredChange[]) : []
}

/** Whether something of it still has to be decided on. */
export function isWaiting(row: Pick<AssistantProposalRow, 'changes'> | null): boolean {
  return changesOf(row).some((change) => change.state === 'waiting')
}

const shown = ({ id, kind, ref, name, change, settings }: Unit): StoredChange => ({
  id,
  kind,
  ref,
  name: withoutUnseen(name),
  change,
  state: 'waiting',
  ...(settings && { settings }),
})

/**
 * The list a chat shows, in the order things came to it: what waits now, and
 * what was decided on. One that waits again after that reads as waiting.
 */
export function listed(before: readonly StoredChange[], waiting: readonly Unit[]): StoredChange[] {
  const now = new Map(waiting.map((unit) => [unit.id, shown(unit)]))
  const kept = before.flatMap((change) => {
    const again = now.get(change.id)
    now.delete(change.id)
    if (again) return [again]
    return change.state === 'waiting' ? [] : [change]
  })
  return [...kept, ...now.values()]
}

export interface ProposalPlace {
  userId: string
  workflowId: string
}

/** Stores a proposal as a new revision, unless it changed since it was read. */
export async function storeProposal(
  store: AssistantProposalStore,
  place: ProposalPlace,
  opened: AssistantProposalRow | null,
  next: { turnId: string | null; delta: Delta; changes: readonly StoredChange[] },
  whileRunning: boolean,
): Promise<AssistantProposalRow | null> {
  const row: AssistantProposalRow = {
    turnId: next.turnId,
    content: JSON.stringify(next.delta),
    changes: JSON.stringify(next.changes),
    revision: nanoid(),
  }
  if (row.content.length > CONTENT_MAX) {
    throw new HTTPException(422, {
      message: 'Too much waits for the person to decide on. Ask them to keep or discard it first.',
    })
  }
  const stored = await store.write({
    ...place,
    ...row,
    updatedAt: new Date().toISOString(),
    opened: opened?.revision ?? null,
    whileRunning,
  })
  return stored ? row : null
}
