import { contentHash, normalizeStepModules } from '@awaitstep/codegen'
import type { ArtifactIR } from '@awaitstep/ir'
import { canonicalJson } from '../../lib/graph-hash.js'
import { storedDocument } from '../../lib/version-save.js'
import { withSettings } from './settings.js'

/** The Trigger node's id on the canvas: a document holds it beside its nodes. */
export const TRIGGER_ID = '__trigger__'

export type Json = Record<string, unknown>

/** A stored document as this folder reads it: loosely, since only what differs matters. */
export type Doc = Json & {
  nodes: Json[]
  edges: Json[]
  entryNodeId: string
  trigger?: Json
  runtime?: Json
  nameStyle?: unknown
}

/**
 * What a proposal differs in from the saved workflow. Each part has the hash
 * of what it replaces (`base`, null for nothing), so a change someone made to
 * the same thing since is seen; everything else is read from the workflow as
 * it is now.
 */
export interface Delta {
  /** By id, the Trigger node too; null when it goes. A node that stays is without its position. */
  nodes: Record<string, { base: string | null; node: Json | null; name: string }>
  /** By what they connect: added, or null when it goes. */
  edges: Record<string, Json | null>
  /** Where a node that stays would move, and from where. */
  moves: Record<string, { from: unknown; to: unknown }>
  entry: { base: string; id: string } | null
  /** All of them as they were and as they would be: only what differs is laid over the workflow's own. */
  settings: { was: Json; runtime: Json } | null
  files: Record<
    string,
    {
      base: string | null
      file: { source: string; hash: string; size: number } | null
      /** A save of the nodes writes it by itself: it is no change to decide on. */
      follows?: true
    }
  >
}

export const NO_DELTA: Delta = {
  nodes: byId(),
  edges: byId(),
  moves: byId(),
  entry: null,
  settings: null,
  files: byId(),
}

export function isEmpty(delta: Delta): boolean {
  const { nodes, edges, moves, files, entry, settings } = delta
  return (
    [nodes, edges, moves, files].every((part) => Object.keys(part).length === 0) &&
    !entry &&
    !settings
  )
}

/** A stored version's text, in the form a save gives it; null when it is no document. */
export function docOf(irText: string): Doc | null {
  const stored = storedDocument(irText)
  if (!stored || !Array.isArray(stored.nodes) || !Array.isArray(stored.edges)) return null
  return normalizeStepModules(stored as ArtifactIR) as unknown as Doc
}

/** What a hash of a node is of: where it sits is no part of what it does. */
function withoutPosition({ position: _position, ...rest }: Json): Json {
  return rest
}

export const hashOf = (value: Json) => contentHash(canonicalJson(value))

/** The document's nodes by id, the Trigger among them. */
export function nodesOf(doc: Doc): Map<string, Json> {
  return new Map([
    ...(doc.trigger ? [[TRIGGER_ID, doc.trigger] as const] : []),
    ...doc.nodes.map((node) => [String(node['id']), node] as const),
  ])
}

export function nodeHash(node: Json | undefined): string | null {
  return node ? hashOf(withoutPosition(node)) : null
}

/** An edge by what it connects: ids are made anew by whoever writes the graph. */
export function edgeKey(edge: Json): string {
  return JSON.stringify([edge['source'], edge['label'] ?? null, edge['target']])
}

export function edgeEnds(key: string): { source: string; target: string } {
  const [source, , target] = JSON.parse(key) as [string, string | null, string]
  return { source, target }
}

/** A map by ids or paths, which may be any word: "constructor" is no property of it until it is set. */
export function byId<T>(entries: Iterable<readonly [string, T]> = []): Record<string, T> {
  const map = Object.create(null) as Record<string, T>
  for (const [id, value] of entries) map[id] = value
  return map
}

/**
 * The document's settings of its own, with how its code writes names: its files
 * and what they stand for are the project's.
 */
export function settingsOf(doc: Doc): Json {
  const {
    files: _files,
    triggerCode: _triggerCode,
    dependencies: _dependencies,
    ...own
  } = doc.runtime ?? {}
  return { ...own, nameStyle: doc.nameStyle === 'lowercase' ? 'lowercase' : 'typed' }
}

/** The document's settings with the proposed ones among them. */
export function settingsWith(doc: Doc, { was, runtime }: NonNullable<Delta['settings']>): Json {
  return withSettings(was, runtime, settingsOf(doc))
}

const nameOf = (id: string, node: Json) =>
  id === TRIGGER_ID ? 'Trigger' : String(node['name'] ?? id)

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null)

/**
 * The graph `next` as a difference from the saved one. What `before` already
 * replaced keeps the hash it was first worked out from.
 */
export function graphDelta(saved: Doc, next: Doc, before: Delta): Omit<Delta, 'files'> {
  const [was, now] = [nodesOf(saved), nodesOf(next)]
  const nodes: Delta['nodes'] = byId()
  const moves: Delta['moves'] = byId()
  for (const id of new Set([...was.keys(), ...now.keys()])) {
    const [old, node] = [was.get(id), now.get(id)]
    const base = nodeHash(old)
    if (nodeHash(node) !== base) {
      const earlier = before.nodes[id]
      nodes[id] = {
        base: earlier ? earlier.base : base,
        node: node && old ? withoutPosition(node) : (node ?? null),
        name: nameOf(id, node ?? old!),
      }
    }
    if (old && node && !same(old['position'], node['position'])) {
      moves[id] = { from: old['position'], to: node['position'] }
    }
  }
  const [edgesWere, edgesAre] = [saved, next].map(
    (doc) => new Map(doc.edges.map((edge) => [edgeKey(edge), edge])),
  ) as [Map<string, Json>, Map<string, Json>]
  const edges: Delta['edges'] = byId()
  for (const key of edgesWere.keys()) if (!edgesAre.has(key)) edges[key] = null
  for (const [key, edge] of edgesAre) if (!edgesWere.has(key)) edges[key] = edge
  // An edge that was to go and is gone by now still says what the change was made on.
  for (const [key, edge] of Object.entries(before.edges)) {
    if (edge === null && !edgesWere.has(key) && !edgesAre.has(key)) edges[key] = null
  }
  const [settingsAre, settings] = [settingsOf(saved), settingsOf(next)]
  const earlier = before.settings
  // What `before` already changed stays a change of what it was then.
  const made = earlier ? withSettings(earlier.runtime, earlier.was, settingsAre) : settingsAre
  return {
    nodes,
    edges,
    moves,
    entry:
      saved.entryNodeId === next.entryNodeId
        ? null
        : { base: before.entry?.base ?? saved.entryNodeId, id: next.entryNodeId },
    settings: same(withSettings(made, settings, settingsAre), settingsAre)
      ? null
      : { was: made, runtime: settings },
  }
}

/** The saved document with the graph part of a proposal laid over it. */
export function withDelta(saved: Doc, delta: Delta): Doc {
  const doc: Doc = { ...saved }
  const placed = (id: string, node: Json): Json => {
    const move = delta.moves[id]
    return move && same(move.from, node['position']) ? { ...node, position: move.to } : node
  }
  const replaced = (id: string, old: Json): Json[] => {
    const change = delta.nodes[id]
    if (!change) return [placed(id, old)]
    if (!change.node) return []
    return [
      placed(id, 'position' in old ? { ...change.node, position: old['position'] } : change.node),
    ]
  }
  const known = new Set(saved.nodes.map((node) => String(node['id'])))
  doc.nodes = [
    ...saved.nodes.flatMap((node) => replaced(String(node['id']), node)),
    ...Object.entries(delta.nodes).flatMap(([id, { node }]) =>
      node && id !== TRIGGER_ID && !known.has(id) ? [node] : [],
    ),
  ]
  const trigger = saved.trigger
    ? replaced(TRIGGER_ID, saved.trigger)[0]
    : (delta.nodes[TRIGGER_ID]?.node ?? undefined)
  if (trigger) doc.trigger = trigger
  else delete doc.trigger
  const ids = new Set(doc.nodes.map((node) => String(node['id'])))
  if (delta.entry && ids.has(delta.entry.id)) doc.entryNodeId = delta.entry.id
  doc.edges = edgesWith(saved, delta, ids)
  if (delta.settings) {
    const { files, triggerCode, dependencies } = saved.runtime ?? {}
    const { nameStyle, ...runtime } = settingsWith(saved, delta.settings)
    // Said outright: a save of a document that doesn't say keeps what the version before it did.
    if (nameStyle !== settingsOf(saved)['nameStyle']) doc.nameStyle = nameStyle
    doc.runtime = {
      ...runtime,
      ...(files !== undefined && { files }),
      ...(triggerCode !== undefined && { triggerCode }),
      ...(dependencies !== undefined && { dependencies }),
    }
  }
  return doc
}

/** Only edges between nodes that are there, each with an id of its own. */
function edgesWith(saved: Doc, delta: Delta, nodeIds: ReadonlySet<string>): Json[] {
  const stays = saved.edges.filter((edge) => delta.edges[edgeKey(edge)] !== null)
  const had = new Set(stays.map(edgeKey))
  const added = Object.entries(delta.edges).flatMap(([key, edge]) =>
    edge && !had.has(key) ? [edge] : [],
  )
  const used = new Set<string>()
  return [...stays, ...added]
    .filter((edge) => nodeIds.has(String(edge['source'])) && nodeIds.has(String(edge['target'])))
    .map((edge) => {
      const wanted = String(edge['id'])
      const id = used.has(wanted) ? `edge-${contentHash(edgeKey(edge)).slice(0, 16)}` : wanted
      used.add(id)
      return id === wanted ? edge : { ...edge, id }
    })
}
