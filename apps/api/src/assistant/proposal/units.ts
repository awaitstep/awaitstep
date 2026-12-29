import type { AssistantProposedChange } from '@awaitstep/ir'
import { settingsChanged, settingsEdited } from './settings.js'
import {
  NO_DELTA,
  byId,
  edgeEnds,
  edgeKey,
  nodeHash,
  nodesOf,
  settingsOf,
  settingsWith,
  type Delta,
  type Doc,
} from './delta.js'

const LAYOUT = 'layout'
const SETTINGS = 'settings'

/** A change as it is kept or discarded. */
export interface Unit extends Omit<AssistantProposedChange, 'state'> {
  /** The connections that come and go with it. */
  edges: string[]
  /** It makes another node the first one. */
  entry: boolean
  /** The ids of all that can only go together with it, itself among them. */
  group: string[]
}

/** Nodes joined into sets by calling `join`. */
function sets(ids: Iterable<string>) {
  const parent = new Map([...ids].map((id) => [id, id]))
  const rootOf = (id: string): string => {
    const up = parent.get(id)!
    return up === id ? id : rootOf(up)
  }
  return {
    rootOf,
    join: (a: string, b: string) => void parent.set(rootOf(a), rootOf(b)),
  }
}

/**
 * A proposal as changes to decide on: one per node or file. New and removed
 * nodes that follow each other are one group, since either alone would leave
 * the other hanging loose. A connection belongs to the new or removed node at
 * its end, or beside it, and else to the node it leaves from.
 */
export function unitsOf(delta: Delta): Unit[] {
  const nodes = Object.entries(delta.nodes)
  const structural = new Set(
    nodes.flatMap(([id, { base, node }]) => (base === null || node === null ? [id] : [])),
  )
  const { rootOf, join } = sets(structural)
  const edges = Object.keys(delta.edges).map((key) => ({ key, ...edgeEnds(key) }))
  const touches = new Map<string, Set<string>>()
  for (const { source, target } of edges) {
    if (structural.has(source) && structural.has(target)) join(source, target)
    for (const [node, beside] of [
      [source, target],
      [target, source],
    ] as const) {
      if (structural.has(node)) touches.set(beside, (touches.get(beside) ?? new Set()).add(node))
    }
  }
  const between = edges.map((edge) => {
    if (structural.has(edge.source)) return { ...edge, owner: edge.source }
    if (structural.has(edge.target)) return { ...edge, owner: edge.target }
    const ends = [...(touches.get(edge.target) ?? [])].map(rootOf)
    const both = [...(touches.get(edge.source) ?? [])].filter((id) => ends.includes(rootOf(id)))
    for (const id of both) join(both[0]!, id)
    return { ...edge, owner: both[0] ?? edge.source }
  })
  const entryOwner = delta.entry && ownerOfEntry(delta.entry, structural)

  // A node that is itself unchanged, but connected otherwise.
  const rewired = new Set(
    [...between.map(({ owner }) => owner), ...(entryOwner ? [entryOwner] : [])].filter(
      (id) => !delta.nodes[id],
    ),
  )
  const members = (id: string) =>
    structural.has(id)
      ? [...structural].filter((other) => rootOf(other) === rootOf(id)).map(nodeUnit)
      : [nodeUnit(id)]
  const units: Unit[] = [...nodes.map(([id]) => id), ...rewired].map((id) => {
    const change = delta.nodes[id]
    return {
      id: nodeUnit(id),
      kind: 'node',
      ref: id,
      name: change?.name ?? id,
      change: change?.node === null ? 'removed' : change?.base === null ? 'new' : 'changed',
      edges: between.flatMap(({ key, owner }) => (owner === id ? [key] : [])),
      entry: entryOwner === id,
      group: members(id),
    }
  })
  if (delta.settings) units.push(alone(SETTINGS, 'Workflow settings', 'changed'))
  for (const [path, { base, file, follows }] of Object.entries(delta.files)) {
    if (follows) continue
    const change = file === null ? 'removed' : base === null ? 'new' : 'changed'
    units.push({ ...alone('file', path, change, `file:${path}`), ref: path })
  }
  if (units.every((unit) => unit.kind !== 'node') && Object.keys(delta.moves).length > 0) {
    units.push(alone(LAYOUT, 'Layout', 'changed'))
  }
  return units
}

const nodeUnit = (id: string) => `node:${id}`

function alone(
  kind: Exclude<Unit['kind'], 'node'>,
  name: string,
  change: Unit['change'],
  id: string = kind,
): Unit {
  return { id, kind, ref: '', name, change, edges: [], entry: false, group: [id] }
}

function ownerOfEntry(entry: NonNullable<Delta['entry']>, structural: ReadonlySet<string>) {
  return structural.has(entry.id) || !structural.has(entry.base) ? entry.id : entry.base
}

/** With what a proposal holds no copy of: the names of nodes that only changed connections, and the settings as they are. */
export function named(units: readonly Unit[], doc: Doc, delta: Delta): Unit[] {
  const nodes = nodesOf(doc)
  return units.map((unit) => {
    if (unit.kind === 'settings' && delta.settings) {
      return {
        ...unit,
        settings: settingsChanged(settingsOf(doc), settingsWith(doc, delta.settings)),
      }
    }
    return unit.kind === 'node' && unit.name === unit.ref
      ? { ...unit, name: String(nodes.get(unit.ref)?.['name'] ?? unit.ref) }
      : unit
  })
}

/** Only what belongs to these changes; the moves go with the first nodes that are picked. */
export function partOf(delta: Delta, units: readonly Unit[]): Delta {
  const nodes = units.filter((unit) => unit.kind === 'node')
  const files = new Set(units.filter(({ kind }) => kind === 'file').map(({ ref }) => ref))
  const has = (kind: Unit['kind']) => units.some((unit) => unit.kind === kind)
  return {
    nodes: pick(
      delta.nodes,
      nodes.map(({ ref }) => ref),
    ),
    edges: pick(
      delta.edges,
      nodes.flatMap(({ edges }) => edges),
    ),
    moves: nodes.length > 0 || has(LAYOUT) ? delta.moves : NO_DELTA.moves,
    entry: nodes.some(({ entry }) => entry) ? delta.entry : null,
    settings: has(SETTINGS) ? delta.settings : null,
    files: pick(
      delta.files,
      Object.entries(delta.files).flatMap(([path, { follows }]) =>
        (follows ? nodes.length > 0 : files.has(path)) ? [path] : [],
      ),
    ),
  }
}

/** What is left once these changes are decided on. */
export function restOf(delta: Delta, decided: readonly Unit[]): Delta {
  const ids = new Set(decided.map(({ id }) => id))
  return partOf(
    delta,
    unitsOf(delta).filter(({ id }) => !ids.has(id)),
  )
}

function pick<T>(from: Record<string, T>, keys: readonly string[]): Record<string, T> {
  return byId(keys.flatMap((key) => (Object.hasOwn(from, key) ? [[key, from[key]!] as const] : [])))
}

/** Whether what the change was made on is no longer what is saved. */
export function editedSince(
  unit: Unit,
  delta: Delta,
  saved: Doc,
  fileHashes: ReadonlyMap<string, string>,
): boolean {
  switch (unit.kind) {
    case 'layout':
      return false
    case 'settings':
      return (
        delta.settings !== null &&
        settingsEdited(delta.settings.was, delta.settings.runtime, settingsOf(saved))
      )
    case 'file':
      return delta.files[unit.ref]?.base !== (fileHashes.get(unit.ref) ?? null)
    case 'node': {
      const nodes = nodesOf(saved)
      const change = delta.nodes[unit.ref]
      if (change && change.base !== nodeHash(nodes.get(unit.ref))) return true
      if (unit.entry && delta.entry?.base !== saved.entryNodeId) return true
      const edges = new Set(saved.edges.map(edgeKey))
      // A node at the other end is there, or comes with this group.
      const there = (id: string) => nodes.has(id) || unit.group.includes(nodeUnit(id))
      return unit.edges.some((key) => {
        const { source, target } = edgeEnds(key)
        return delta.edges[key] === null ? !edges.has(key) : !there(source) || !there(target)
      })
    }
  }
}
