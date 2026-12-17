import type { WorkflowNode } from '@awaitstep/ir'
import type { GenerationContext } from '../../context.js'

/**
 * The statement that leaves from here, as an Exit writes it: the loop's leave inside a loop's body,
 * or `return;` to end the body. Marks the loop's flag used when the leave sets it.
 */
export function exitStatement(ctx?: Pick<GenerationContext, 'loopExit'>): string {
  const loopExit = ctx?.loopExit
  if (!loopExit) return 'return;'
  if (loopExit.setsFlag) loopExit.use.used = true
  return loopExit.leave
}

/**
 * An Exit node: leaves the enclosing loop the way its context says (`break`
 * in the loop's body, setting the round's stop flag and ending the arm inside
 * a parallel's arm), or ends the surrounding body with `return` outside a loop.
 */
export function generateBreak(
  node: WorkflowNode,
  ctx?: Pick<GenerationContext, 'loopExit'>,
): string {
  const condition = node.data.condition as string | undefined
  const leave = exitStatement(ctx)
  if (condition && condition.trim()) {
    return `if (${condition.trim()}) ${leave}`
  }
  return leave
}
