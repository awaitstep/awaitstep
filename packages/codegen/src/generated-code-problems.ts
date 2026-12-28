import type { ValidationError, WorkflowIR } from '@awaitstep/ir'
import { generatedNameProblems } from './generated-name-problems.js'
import { generationLimitProblems } from './generation-limits.js'
import { inlineJumpProblems } from './inline-jumps.js'
import { inlineReturnProblems } from './inline-returns.js'
import { outOfScopeNameProblems } from './code-field-scope.js'
import { placementProblems } from './placement-problems.js'

/**
 * Everything about a graph that its generated code could not run as drawn:
 * a name the generated code also binds, a node connected inside a container
 * that would run outside it, an inline step's `return` that cuts the rest
 * short, an inline `break` or `continue` that reaches no loop, and a
 * condition, a loop's collection or a step's `inputs.<name>` naming what
 * isn't in scope where its node runs. A save, the editor's check, a source check and a deploy all
 * ask this one question, so they refuse the same graphs with the same words.
 * A graph past the generator's limits is reported alone: the other checks
 * walk it as the generator would, and can take as long on it. At most
 * {@link MAX_GENERATED_CODE_PROBLEMS} are listed: the list is a save's
 * answer, and fixing the first of them usually changes the rest.
 */
export function generatedCodeProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'> & { kind?: string },
): ValidationError[] {
  const limits = generationLimitProblems(ir)
  if (limits.length > 0) return limits.slice(0, MAX_GENERATED_CODE_PROBLEMS)
  const problems: ValidationError[] = []
  for (const check of [
    generatedNameProblems,
    placementProblems,
    inlineReturnProblems,
    inlineJumpProblems,
    outOfScopeNameProblems,
  ]) {
    for (const problem of check(ir)) {
      if (problems.length >= MAX_GENERATED_CODE_PROBLEMS) return problems
      problems.push(problem)
    }
  }
  return problems
}

/** The most problems {@link generatedCodeProblems} lists for one graph. */
export const MAX_GENERATED_CODE_PROBLEMS = 200
