import { branchLabels, CONTINUE_LABEL, validateArtifact, type ArtifactIR } from '@awaitstep/ir'
import {
  generatedCodeProblems,
  generationLimitProblems,
  graphExpressionProblems,
  stepModuleProblems,
} from '@awaitstep/codegen'
import { canonicalJson } from '../../lib/graph-hash.js'
import { nodesOf, withDelta, type Delta, type Doc } from './delta.js'
import { importNeeds, type Need } from './imports.js'
import { partOf, unitsOf, type Unit } from './units.js'

/** Past this many other changes none is tried by itself any more: all of them are named. */
const TRIED_ALONE = 12

/** Connections on a path their branch doesn't have: no code comes of what follows them. */
function lostArms({ nodes, edges }: Pick<ArtifactIR, 'nodes' | 'edges'>) {
  const arms = new Map(
    nodes.flatMap((node) =>
      node.type === 'branch' ? [[node.id, new Set(branchLabels(node.data))] as const] : [],
    ),
  )
  return edges.flatMap(({ source, label, target }) => {
    if (!label || label === CONTINUE_LABEL || (arms.get(source)?.has(label) ?? true)) return []
    return [{ source, label, target }]
  })
}

/** A path that `kept` takes away while the workflow, as it is now, has a node on it: that would never run. */
export function pathTaken(saved: Doc, kept: Doc): { of: string; path: string; to: string } | null {
  const had = new Set(lostArms(graphOf(saved)).map((arm) => canonicalJson(arm)))
  const arm = lostArms(graphOf(kept)).find((lost) => !had.has(canonicalJson(lost)))
  if (!arm) return null
  const name = (id: string) => String(nodesOf(kept).get(id)?.['name'] ?? id)
  return { of: name(arm.source), path: arm.label, to: name(arm.target) }
}

/** What was saved once is a graph: only its nodes and edges are read. */
const graphOf = (doc: Doc) => doc as unknown as ArtifactIR

/** What a save or a deploy would refuse the document for, or leave out of its code. */
function problemsOf(doc: Doc): Set<string> {
  const valid = validateArtifact(doc)
  if (!valid.ok) return new Set(valid.errors.map(({ path, message }) => `${path}: ${message}`))
  const limits = generationLimitProblems(valid.value)
  if (limits.length > 0) return new Set(limits.map(({ message }) => message))
  return new Set([
    ...lostArms(valid.value).map(({ source, label, target }) => `${source}: ${label} → ${target}`),
    ...stepModuleProblems(valid.value).map(({ message }) => message),
    ...generatedCodeProblems(valid.value).map(({ message }) => message),
    ...graphExpressionProblems(valid.value).map(
      ({ nodeId, message }) => `${String(nodeId)}: ${message}`,
    ),
  ])
}

/**
 * The other changes that `picked` can't be decided on without, itself left
 * out: the rest of their groups, the files their code imports, and whatever
 * the workflow would not work without. Kept, the workflow gets them;
 * discarded, what waits loses them. `sources`: see `importNeeds`.
 */
export function needsOf(
  saved: Doc,
  delta: Delta,
  picked: readonly Unit[],
  how: 'keep' | 'discard',
  sources: ReadonlyMap<string, string>,
): Unit[] {
  const units = unitsOf(delta)
  const ids = together(units, picked, importNeeds(units, delta, saved, sources), how)
  const others = units.filter(({ id }) => !ids.has(id))
  const tied = units.filter(({ id }) => ids.has(id) && !picked.some((unit) => unit.id === id))
  const noNode = units.every(({ id, kind }) => !ids.has(id) || kind !== 'node')
  if (others.length === 0 || noNode) return tied

  const whole = withDelta(saved, delta)
  // What was wrong before, or is with all of it, isn't for want of a change.
  const known = new Set([...problemsOf(saved), ...problemsOf(whole)])
  const worksWith = (more: readonly Unit[]) => {
    const taken = new Set([...ids, ...more.flatMap(({ group }) => group)])
    const part = units.filter(({ id }) => taken.has(id) === (how === 'keep'))
    const problems = problemsOf(withDelta(saved, partOf(delta, part)))
    return [...problems].every((problem) => known.has(problem))
  }
  if (worksWith([])) return tied
  const nodes = others.filter(({ kind }) => kind === 'node')
  const one = nodes.slice(0, TRIED_ALONE).find((unit) => worksWith([unit]))
  if (!one) return [...tied, ...nodes]
  return [...tied, ...nodes.filter(({ id }) => one.group.includes(id))]
}

/** What was picked with the rest of its groups and all that hangs on their files. */
function together(
  units: readonly Unit[],
  picked: readonly Unit[],
  needs: readonly Need[],
  how: 'keep' | 'discard',
): Set<string> {
  const groups = new Map(units.map(({ id, group }) => [id, group]))
  const ids = new Set<string>()
  const next = picked.map(({ id }) => id)
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (ids.has(id)) continue
    ids.add(id)
    next.push(...(groups.get(id) ?? []))
    for (const [one, needed] of needs) {
      if (how === 'keep' && one === id) next.push(needed)
      if (how === 'discard' && needed === id) next.push(one)
    }
  }
  return ids
}
