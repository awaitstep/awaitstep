import { validateArtifact } from '@awaitstep/ir'
import {
  generatedCodeProblems,
  generationLimitProblems,
  graphExpressionProblems,
  stepModuleProblems,
} from '@awaitstep/codegen'
import { withDelta, type Delta, type Doc } from './delta.js'
import { importNeeds, type Need } from './imports.js'
import { partOf, unitsOf, type Unit } from './units.js'

/** Past this many other changes none is tried by itself any more: all of them are named. */
const TRIED_ALONE = 12

/** What a save or a deploy would refuse the document for. */
function problemsOf(doc: Doc): Set<string> {
  const valid = validateArtifact(doc)
  if (!valid.ok) return new Set(valid.errors.map(({ path, message }) => `${path}: ${message}`))
  const limits = generationLimitProblems(valid.value)
  if (limits.length > 0) return new Set(limits.map(({ message }) => message))
  return new Set([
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
