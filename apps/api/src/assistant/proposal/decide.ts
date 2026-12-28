import type { AssistantProposalRefusal } from '@awaitstep/ir'
import type { AssistantProposalRow, AssistantProposalStore, DatabaseAdapter } from '@awaitstep/db'
import { apiPath, type ToolContext } from '../../mcp/tools/tool.js'
import { canonicalJson, graphHash } from '../../lib/graph-hash.js'
import { byId, docOf, nodeHash, nodesOf, withDelta, type Delta, type Doc } from './delta.js'
import { needsOf, pathTaken } from './needs.js'
import { changesOf, deltaOf, storeProposal, type ProposalPlace } from './stored.js'
import { editedSince, named, partOf, restOf, unitsOf, type Unit } from './units.js'

export interface Decision {
  how: 'keep' | 'discard'
  /** The changes, by id. */
  ids: readonly string[]
  /** The proposal the person was looking at. */
  revision: string
  /** Those to keep over what the person changed there themselves. */
  over: readonly string[]
}

export type Decided =
  | { ok: true }
  | { ok: false; refusal: AssistantProposalRefusal }
  /** A route refused the save, in its own words. */
  | { ok: false; status: number; error: string }

const CHANGED: Decided = { ok: false, refusal: { problem: 'changed' } }

/**
 * Keeps or discards some of what was proposed. Kept changes are saved as the
 * person, by the same routes as any save, on the workflow as it is now. When
 * one of them is refused the ones saved before it are kept, and those after
 * it still wait. `callApi` calls as the person, without the proposal.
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
  // Without a version left, such as after an Undo, there is nothing to keep it on; it can still go.
  if (!proposal || proposal.revision !== revision || (!saved && how === 'keep')) return CHANGED
  const delta = deltaOf(proposal)
  const units = saved ? named(unitsOf(delta), saved, delta) : unitsOf(delta)
  const picked = units.filter(({ id }) => ids.includes(id))
  if (picked.length !== ids.length) return CHANGED

  if (!saved) {
    await settle(store, place, proposal, picked, how)
    return { ok: true }
  }
  const goes = Object.values(delta.files).some(({ file }) => !file)
  const sources = goes ? await db.listWorkflowFileSources(workflowId, Object.keys(delta.files)) : []
  const were = new Map(sources.map(({ path, source }) => [path, source]))
  const needs = needsOf(saved, delta, picked, how, were)
  if (needs.length > 0) {
    const names = new Map(units.map(({ id, name }) => [id, name]))
    return {
      ok: false,
      refusal: { problem: 'needs', needs: needs.map(({ id }) => ({ id, name: names.get(id)! })) },
    }
  }
  if (how === 'keep') {
    const hashes = new Map(files.map((file) => [file.path, file.hash]))
    const edited = picked.filter(
      (unit) => !over.includes(unit.id) && editedSince(unit, delta, saved, hashes),
    )
    if (edited.length > 0) {
      return { ok: false, refusal: { problem: 'edited', edited: edited.map(({ id }) => id) } }
    }
    const there = nodesOf(saved)
    const gone = picked.find(({ kind, ref }) => {
      const change = kind === 'node' ? delta.nodes[ref] : undefined
      return change?.base && change.node && !there.has(ref)
    })
    if (gone) {
      const error = `“${gone.name}” was deleted from the workflow. Discard Steppy’s change to it.`
      return { ok: false, status: 422, error }
    }
    const part = partOf(delta, picked)
    const taken = pathTaken(saved, withDelta(saved, part))
    if (taken) {
      const error = `Steppy’s change to “${taken.of}” removes the path “${taken.path}”, which now leads to “${taken.to}”. Discard the change, or connect “${taken.to}” elsewhere first.`
      return { ok: false, status: 422, error }
    }
    const { done, refused } = await save(db, callApi, workflowId, {
      saved,
      part,
      baseGraphHash: graphHash(latest!.ir),
      hashes,
    })
    const kept = picked.filter(({ kind, ref }) =>
      kind === 'file' ? done.has(ref) : done.has(null),
    )
    if (kept.length > 0) await settle(store, place, proposal, kept, how)
    return refused ?? { ok: true }
  }
  await settle(store, place, proposal, picked, how)
  return { ok: true }
}

interface Saved {
  /** The files that were saved, by path, and null for the graph. */
  done: ReadonlySet<string | null>
  refused: Exclude<Decided, { ok: true }> | null
}

/**
 * New and changed files first, each on its hash: nothing uses one yet if the
 * rest is refused. Then the graph, guarded on the one it was laid over, and
 * last the files that go, which it no longer uses.
 */
async function save(
  db: DatabaseAdapter,
  callApi: ToolContext['callApi'],
  id: string,
  {
    saved,
    part,
    baseGraphHash,
    hashes,
  }: { saved: Doc; part: Delta; baseGraphHash: string; hashes: ReadonlyMap<string, string> },
): Promise<Saved> {
  const done = new Set<string | null>()
  const files = Object.entries(part.files).filter(([, { follows }]) => !follows)
  for (const [path, { file }] of files) {
    if (!file) continue
    const hash = hashes.get(path)
    const res = await callApi(fileUrl(id, path), {
      method: 'PUT',
      headers: hash ? { 'If-Match': `"${hash}"` } : { 'If-None-Match': '*' },
      body: { source: file.source },
    })
    if (!res.ok) return { done, refused: await refusedBy(res) }
    done.add(path)
  }
  const { files: _files, ...graph } = part
  if (Object.values(graph).some((of) => of && Object.keys(of).length > 0)) {
    const res = await callApi(apiPath('/api/workflows/:id/versions', { id }, {}), {
      method: 'POST',
      body: { ir: withDelta(saved, part), baseGraphHash },
    })
    if (!res.ok) return { done, refused: await refusedBy(res) }
  }
  done.add(null)
  const removed = files.filter(([, { file }]) => !file)
  // As they are now: the save of the graph may have written some of them.
  const now = removed.length > 0 ? await db.listWorkflowFileSummaries(id) : []
  for (const [path] of removed) {
    const hash = now.find((file) => file.path === path)?.hash
    if (hash) {
      const headers = { 'If-Match': `"${hash}"` }
      const res = await callApi(fileUrl(id, path), { method: 'DELETE', headers })
      if (!res.ok) return { done, refused: await refusedBy(res) }
    }
    done.add(path)
  }
  // Refused, the files are saved all the same: the next save or deploy takes them into a version.
  if (files.length > 0) {
    await callApi(apiPath('/api/workflows/:id/versions/commit', { id }, {}), {
      method: 'POST',
      body: {},
    })
  }
  return { done, refused: null }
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

/**
 * Takes the decided changes out of the proposal. One that Steppy wrote again
 * meanwhile was not what the person saw: it goes on waiting, as a change to
 * what they kept.
 */
async function settle(
  store: AssistantProposalStore,
  place: ProposalPlace,
  opened: AssistantProposalRow,
  picked: readonly Unit[],
  how: Decision['how'],
): Promise<void> {
  const at = new Date().toISOString()
  const state = how === 'keep' ? ('kept' as const) : ('discarded' as const)
  const seen = deltaOf(opened)
  let from: AssistantProposalRow | null = opened
  for (let attempt = 0; from && attempt < 3; attempt++) {
    const now = deltaOf(from)
    const decided = picked.filter((unit) => asSeen(unit, seen, now))
    const again = picked.filter((unit) => !decided.includes(unit))
    const ids = new Set(decided.map(({ id }) => id))
    const changes = changesOf(from).map((change) =>
      ids.has(change.id) ? { ...change, state, at } : change,
    )
    const rest = restOf(now, decided)
    const delta = how === 'keep' ? onKept(rest, seen, again) : rest
    if (await storeProposal(store, place, from, { turnId: from.turnId, delta, changes }, false)) {
      return
    }
    from = (await store.read(place.userId, place.workflowId, null)).proposal
  }
}

function asSeen(unit: Unit, seen: Delta, now: Delta): boolean {
  const current = unitsOf(now).find(({ id }) => id === unit.id)
  // Taken back meanwhile: there is nothing left of it to ask about.
  if (!current) return true
  const [was, is] = [partOf(seen, [unit]), partOf(now, [current])].map(({ moves: _, ...part }) =>
    canonicalJson(part),
  )
  return was === is
}

/** What was written again, as a change to the version of it that was just saved. */
function onKept(delta: Delta, kept: Delta, again: readonly Unit[]): Delta {
  const next = {
    ...delta,
    nodes: byId(Object.entries(delta.nodes)),
    files: byId(Object.entries(delta.files)),
  }
  for (const { kind, ref } of again) {
    if (kind === 'settings' && next.settings && kept.settings) {
      next.settings = { ...next.settings, was: kept.settings.runtime }
    }
    const [node, file] = [next.nodes[ref], next.files[ref]]
    const [keptNode, keptFile] = [kept.nodes[ref], kept.files[ref]]
    if (kind === 'node' && node && keptNode) {
      next.nodes[ref] = { ...node, base: nodeHash(keptNode.node ?? undefined) }
    }
    if (kind === 'file' && file && keptFile) {
      next.files[ref] = { ...file, base: keptFile.file?.hash ?? null }
    }
  }
  return next
}
