import { validateArtifact } from '@awaitstep/ir'
import {
  generatedCodeProblems,
  generationLimitProblems,
  graphExpressionProblems,
  stepModuleProblems,
} from '@awaitstep/codegen'
import { withDelta, type Delta, type Doc } from './delta.js'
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
 * out: the rest of their groups, and whatever the workflow would not work
 * without. Kept, the workflow gets them; discarded, what waits loses them.
 */
export function needsOf(
  saved: Doc,
  delta: Delta,
  picked: readonly Unit[],
  how: 'keep' | 'discard',
): Unit[] {
  const units = unitsOf(delta)
  const ids = new Set(picked.flatMap(({ group }) => group))
  const others = units.filter(({ id }) => !ids.has(id))
  const grouped = units.filter(({ id }) => ids.has(id) && !picked.some((unit) => unit.id === id))
  if (others.length === 0 || picked.every(({ kind }) => kind !== 'node')) return grouped

  const whole = withDelta(saved, delta)
  // What was wrong before, or is with all of it, isn't for want of a change.
  const known = new Set([...problemsOf(saved), ...problemsOf(whole)])
  const worksWith = (more: readonly Unit[]) => {
    const taken = new Set([...ids, ...more.flatMap(({ group }) => group)])
    const part = units.filter(({ id }) => taken.has(id) === (how === 'keep'))
    const problems = problemsOf(withDelta(saved, partOf(delta, part)))
    return [...problems].every((problem) => known.has(problem))
  }
  if (worksWith([])) return grouped
  const nodes = others.filter(({ kind }) => kind === 'node')
  const one = nodes.slice(0, TRIED_ALONE).find((unit) => worksWith([unit]))
  if (!one) return [...grouped, ...nodes]
  return [...grouped, ...nodes.filter(({ id }) => one.group.includes(id))]
}
