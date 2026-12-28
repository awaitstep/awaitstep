import type { AssistantProposalRefusal } from '@awaitstep/ir'
import type { AssistantProposalRow, AssistantProposalStore, DatabaseAdapter } from '@awaitstep/db'
import { graphHash } from '../../lib/graph-hash.js'
import { apiPath, type ToolContext } from '../../mcp/tools/tool.js'
import { docOf, withDelta, type Delta, type Doc } from './delta.js'
import { needsOf } from './needs.js'
import { changesOf, deltaOf, storeProposal, type ProposalPlace } from './stored.js'
import { editedSince, named, partOf, restOf, unitsOf, type Unit } from './units.js'

export interface Decision {
  how: 'keep' | 'discard'
  /** The changes, by id. */
  ids: readonly string[]
  /** The proposal the person was looking at. */
  revision: string
  /** Keep them over what the person changed there themselves. */
  over: boolean
}

export type Decided =
  | { ok: true }
  | { ok: false; refusal: AssistantProposalRefusal }
  /** A route refused the save, in its own words. */
  | { ok: false; status: number; error: string }

const CHANGED: Decided = { ok: false, refusal: { problem: 'changed' } }

/**
 * Keeps or discards some of what was proposed. Kept changes are saved as the
 * person, by the same routes as any save, on the workflow as it is now;
 * nothing is saved when one of them can't be. `callApi` calls as the person,
 * without the proposal.
 */
export async function decide(
  db: DatabaseAdapter,
  store: AssistantProposalStore,
  place: ProposalPlace,
  callApi: ToolContext['callApi'],
  { how, ids, revision, over }: Decision,
): Promise<Decided> {
  const { workflowId, userId } = place
  const [{ proposal }, latest, files] = await Promise.all([
    store.read(userId, workflowId, null),
    db.getLatestGraph(workflowId),
    db.listWorkflowFileSummaries(workflowId),
  ])
  const saved = latest && docOf(latest.ir)
  if (!proposal || !saved || proposal.revision !== revision) return CHANGED
  const delta = deltaOf(proposal)
  const units = named(unitsOf(delta), saved)
  const picked = units.filter(({ id }) => ids.includes(id))
  if (picked.length !== ids.length) return CHANGED

  const needs = needsOf(saved, delta, picked, how)
  if (needs.length > 0) {
    const names = new Map(units.map(({ id, name }) => [id, name]))
    return {
      ok: false,
      refusal: { problem: 'needs', needs: needs.map(({ id }) => ({ id, name: names.get(id)! })) },
    }
  }
  if (how === 'keep') {
    const hashes = new Map(files.map((file) => [file.path, file.hash]))
    const edited = picked.filter((unit) => editedSince(unit, delta, saved, hashes))
    if (edited.length > 0 && !over) {
      return { ok: false, refusal: { problem: 'edited', edited: edited.map(({ id }) => id) } }
    }
    const refused = await save(db, callApi, workflowId, {
      saved,
      part: partOf(delta, picked),
      baseGraphHash: graphHash(latest.ir),
    })
    if (refused) return refused
  }
  await settle(store, place, proposal, picked, how)
  return { ok: true }
}

/** The graph first, guarded on the one it was laid over; then each file, on its hash. */
async function save(
  db: DatabaseAdapter,
  callApi: ToolContext['callApi'],
  id: string,
  { saved, part, baseGraphHash }: { saved: Doc; part: Delta; baseGraphHash: string },
): Promise<Exclude<Decided, { ok: true }> | null> {
  const files = Object.entries(part.files).filter(([, { follows }]) => !follows)
  const { files: _files, ...graph } = part
  if (Object.values(graph).some((of) => of && Object.keys(of).length > 0)) {
    const ir = withDelta(saved, part)
    const res = await callApi(apiPath('/api/workflows/:id/versions', { id }, {}), {
      method: 'POST',
      body: { ir, baseGraphHash },
    })
    if (!res.ok) return refusedBy(res)
  }
  if (files.length === 0) return null
  // As they are now: the save of the graph may have written some of them.
  const hashes = new Map(
    (await db.listWorkflowFileSummaries(id)).map((file) => [file.path, file.hash]),
  )
  for (const [path, { file }] of files) {
    const hash = hashes.get(path)
    if (!file && !hash) continue
    const res = await callApi(fileUrl(id, path), {
      method: file ? 'PUT' : 'DELETE',
      headers: hash ? { 'If-Match': `"${hash}"` } : { 'If-None-Match': '*' },
      ...(file && { body: { source: file.source } }),
    })
    if (!res.ok) return refusedBy(res)
  }
  const res = await callApi(apiPath('/api/workflows/:id/versions/commit', { id }, {}), {
    method: 'POST',
    body: {},
  })
  return res.ok ? null : refusedBy(res)
}

const fileUrl = (id: string, path: string) =>
  `${apiPath('/api/workflows/:id/files', { id }, {})}/${path.split('/').map(encodeURIComponent).join('/')}`

async function refusedBy(res: Response): Promise<Exclude<Decided, { ok: true }>> {
  if (res.status === 409) return { ok: false, refusal: { problem: 'changed' } }
  const body = (await res.json().catch(() => ({}))) as {
    error?: string
    details?: { message?: string }[]
  }
  const error = body.details?.[0]?.message ?? body.error ?? 'It couldn’t be saved.'
  return { ok: false, status: res.status, error }
}

/** Takes the decided changes out of the proposal; one that moved on meanwhile is asked again, on what it is now. */
async function settle(
  store: AssistantProposalStore,
  place: ProposalPlace,
  opened: AssistantProposalRow,
  picked: readonly Unit[],
  how: Decision['how'],
): Promise<void> {
  const ids = new Set(picked.map(({ id }) => id))
  const at = new Date().toISOString()
  const state = how === 'keep' ? ('kept' as const) : ('discarded' as const)
  let from: AssistantProposalRow | null = opened
  for (let attempt = 0; from && attempt < 3; attempt++) {
    const changes = changesOf(from).map((change) =>
      ids.has(change.id) ? { ...change, state, at } : change,
    )
    const next = { turnId: from.turnId, delta: restOf(deltaOf(from), picked), changes }
    if (await storeProposal(store, place, from, next, false)) return
    from = (await store.read(place.userId, place.workflowId, null)).proposal
  }
}
